import * as mariadb from 'mariadb';
import { initIssueTables } from './issues';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.join(process.cwd(), '.env') });

export const pool = mariadb.createPool({
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || process.env.DB_PASS || '',
  database: process.env.DB_NAME || 'overheat',
  port: parseInt(process.env.DB_PORT || '3306'),
  connectionLimit: parseInt(process.env.DB_CONNECTION_LIMIT || '8')
});

async function columnExists(conn: mariadb.PoolConnection, table: string, column: string): Promise<boolean> {
    const rows = await conn.query(
        `SELECT COUNT(*) AS count
         FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
        [table, column]
    );
    return Number(rows[0]?.count || 0) > 0;
}

async function indexExists(conn: mariadb.PoolConnection, table: string, indexName: string): Promise<boolean> {
    const rows = await conn.query(
        `SELECT COUNT(*) AS count
         FROM information_schema.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?`,
        [table, indexName]
    );
    return Number(rows[0]?.count || 0) > 0;
}

async function primaryKeyColumns(conn: mariadb.PoolConnection, table: string): Promise<string[]> {
    const rows = await conn.query(
        `SELECT COLUMN_NAME
         FROM information_schema.KEY_COLUMN_USAGE
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_NAME = 'PRIMARY'
         ORDER BY ORDINAL_POSITION`,
        [table]
    );
    return rows.map((row: any) => String(row.COLUMN_NAME));
}

async function tableExists(conn: mariadb.PoolConnection, table: string): Promise<boolean> {
    const rows = await conn.query(
        `SELECT COUNT(*) AS count
         FROM information_schema.TABLES
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
        [table]
    );
    return Number(rows[0]?.count || 0) > 0;
}

async function migrateUserCardsTable(conn: mariadb.PoolConnection) {
    await conn.query(`
        CREATE TABLE IF NOT EXISTS user_cards (
            user_id VARCHAR(50) NOT NULL,
            card_id VARCHAR(50) NOT NULL,
            rarity VARCHAR(10) NOT NULL,
            quantity INT NOT NULL DEFAULT 0,
            PRIMARY KEY (user_id, card_id, rarity)
        )
    `);

    const hasIdColumn = await columnExists(conn, 'user_cards', 'id');
    const hasRarityColumn = await columnExists(conn, 'user_cards', 'rarity');
    const hasQuantityColumn = await columnExists(conn, 'user_cards', 'quantity');
    const pkColumns = await primaryKeyColumns(conn, 'user_cards');
    const uniqueExists = await indexExists(conn, 'user_cards', 'PRIMARY');
    const alreadyNormalized =
        !hasIdColumn &&
        hasRarityColumn &&
        hasQuantityColumn &&
        uniqueExists &&
        pkColumns.length === 3 &&
        pkColumns[0] === 'user_id' &&
        pkColumns[1] === 'card_id' &&
        pkColumns[2] === 'rarity';
    if (alreadyNormalized) {
        return;
    }

    // Never discard legacy copies without a rarity or guess between several printings.
    const malformed = await conn.query(`
        SELECT 1 FROM user_cards
        WHERE card_id IS NULL OR TRIM(SUBSTRING_INDEX(card_id, ':', 1)) = ''
            OR card_id LIKE '%:%:%' OR TRIM(SUBSTRING_INDEX(card_id, ':', -1)) = ''
        LIMIT 1
    `);
    if (malformed.length) {
        throw new Error('Cannot determine a unique rarity for a malformed legacy ID. Original user_cards preserved.');
    }
    const rarity = hasRarityColumn ? "NULLIF(TRIM(rarity), '')" : 'NULL';
    const missing = await conn.query(`
        SELECT DISTINCT card_id FROM user_cards
        WHERE card_id NOT LIKE '%:%' AND ${rarity} IS NULL
    `);
    const defaults: string[] = [];
    if (missing.length) {
        const { loadServerCards } = await import('./card_loader');
        const { legacyRarity } = await import('./card_inventory');
        const cards = await loadServerCards();
        for (const { card_id } of missing) {
            const inferred = legacyRarity(cards, card_id);
            if (!inferred) {
                throw new Error('Cannot determine a unique rarity for a legacy card. Original user_cards preserved.');
            }
            defaults.push(card_id, inferred);
        }
    }
    const fallback = missing.length ? `CASE card_id ${'WHEN ? THEN ? '.repeat(missing.length)}END` : 'NULL';
    const quantity = hasQuantityColumn ? 'COALESCE(quantity, 1)' : '1';
    if (await tableExists(conn, 'user_cards_before_migration') || await tableExists(conn, 'user_cards_migrated')) {
        throw new Error('Found prior inventory migration tables. Verify them before retrying.');
    }
    await conn.query(`
        CREATE TABLE user_cards_migrated (
            user_id VARCHAR(50) NOT NULL,
            card_id VARCHAR(50) NOT NULL,
            rarity VARCHAR(10) NOT NULL,
            quantity INT NOT NULL DEFAULT 0,
            PRIMARY KEY (user_id, card_id, rarity)
        )
    `);
    await conn.query(`
        INSERT INTO user_cards_migrated (user_id, card_id, rarity, quantity)
        SELECT user_id, normalized_card_id, normalized_rarity, SUM(quantity) AS quantity
        FROM (
            SELECT
                user_id,
                CASE
                    WHEN card_id LIKE '%:%' THEN SUBSTRING_INDEX(card_id, ':', 1)
                    ELSE card_id
                END AS normalized_card_id,
                CASE
                    WHEN card_id LIKE '%:%' THEN UPPER(NULLIF(TRIM(SUBSTRING_INDEX(card_id, ':', -1)), ''))
                    ELSE COALESCE(UPPER(${rarity}), ${fallback})
                END AS normalized_rarity,
                ${quantity} AS quantity
            FROM user_cards
        ) normalized
        GROUP BY user_id, normalized_card_id, normalized_rarity
    `, defaults);
    const [counts] = await conn.query(`
        SELECT (SELECT COALESCE(SUM(${quantity}), 0) FROM user_cards) AS before_count,
               (SELECT COALESCE(SUM(quantity), 0) FROM user_cards_migrated) AS after_count
    `);
    if (String(counts.before_count) !== String(counts.after_count)) {
        throw new Error('Inventory copy count changed during migration. Original user_cards preserved.');
    }
    await conn.query('RENAME TABLE user_cards TO user_cards_before_migration, user_cards_migrated TO user_cards');
}

export const dbInit = async () => {
    let conn;
    try {
        conn = await pool.getConnection();
        console.log("Connected to MariaDB successfully");

        await conn.query(`
            CREATE TABLE IF NOT EXISTS users (
                id VARCHAR(50) PRIMARY KEY,
                username VARCHAR(50) UNIQUE NOT NULL,
                email VARCHAR(255) NULL,
                password_hash VARCHAR(255) NOT NULL,
                display_name VARCHAR(50) NOT NULL,
                role VARCHAR(20) DEFAULT 'user',
                coins BIGINT DEFAULT 100000,
                card_crystals BIGINT DEFAULT 100000,
                favorite_card_id VARCHAR(50) DEFAULT 'fav_card',
                favorite_back_id VARCHAR(50) DEFAULT 'default',
                favorite_pet_id VARCHAR(24) NOT NULL DEFAULT 'truth',
                created_at BIGINT
            )
        `);

        if (!(await columnExists(conn, 'users', 'email'))) {
            await conn.query(`ALTER TABLE users ADD COLUMN email VARCHAR(255) NULL AFTER username`);
        }
        if (!(await columnExists(conn, 'users', 'coins'))) {
            await conn.query(`ALTER TABLE users ADD COLUMN coins BIGINT DEFAULT 100000 AFTER role`);
        }
        if (!(await columnExists(conn, 'users', 'card_crystals'))) {
            await conn.query(`ALTER TABLE users ADD COLUMN card_crystals BIGINT DEFAULT 100000 AFTER coins`);
        }
        if (!(await columnExists(conn, 'users', 'favorite_card_id'))) {
            await conn.query(`ALTER TABLE users ADD COLUMN favorite_card_id VARCHAR(50) DEFAULT 'fav_card' AFTER card_crystals`);
        }
        if (!(await columnExists(conn, 'users', 'favorite_back_id'))) {
            await conn.query(`ALTER TABLE users ADD COLUMN favorite_back_id VARCHAR(50) DEFAULT 'default' AFTER favorite_card_id`);
        }
        if (!(await columnExists(conn, 'users', 'favorite_pet_id'))) {
            await conn.query(`ALTER TABLE users ADD COLUMN favorite_pet_id VARCHAR(24) NOT NULL DEFAULT 'truth' AFTER favorite_back_id`);
        }
        if (!(await columnExists(conn, 'users', 'created_at'))) {
            await conn.query(`ALTER TABLE users ADD COLUMN created_at BIGINT NULL AFTER favorite_pet_id`);
        }
        if (!(await columnExists(conn, 'users', 'session_version'))) {
            await conn.query(`ALTER TABLE users ADD COLUMN session_version INT NOT NULL DEFAULT 0 AFTER created_at`);
        }
        if (!(await columnExists(conn, 'users', 'client_session_version'))) {
            await conn.query('ALTER TABLE users ADD COLUMN client_session_version INT NOT NULL DEFAULT 0');
        }
        if (!(await indexExists(conn, 'users', 'uq_users_email'))) {
            await conn.query(`ALTER TABLE users ADD UNIQUE INDEX uq_users_email (email)`);
        }

        await conn.query(`
            CREATE TABLE IF NOT EXISTS games (
                id VARCHAR(50) PRIMARY KEY,
                state JSON NOT NULL,
                status INT DEFAULT 0,
                created_at BIGINT,
                updated_at BIGINT
            )
        `);
        for (const column of ['created_at', 'updated_at']) {
            if (!(await columnExists(conn, 'games', column))) {
                await conn.query(`ALTER TABLE games ADD COLUMN ${column} BIGINT NULL`);
            }
        }

        await conn.query(`
            CREATE TABLE IF NOT EXISTS ai_match_samples (
                id VARCHAR(64) PRIMARY KEY,
                game_id VARCHAR(64) NOT NULL,
                created_at BIGINT NOT NULL,
                finished_at BIGINT NOT NULL,
                mode VARCHAR(32),
                bot_profile_id VARCHAR(64),
                bot_difficulty VARCHAR(16),
                opponent_archetype VARCHAR(32),
                opponent_traits JSON,
                player_deck_hash VARCHAR(64),
                winner_side VARCHAR(16),
                win_reason VARCHAR(64),
                turn_count INT,
                final_phase VARCHAR(32),
                ai_decision_logs JSON,
                battle_logs JSON,
                final_board JSON,
                diagnosis JSON,
                ai_version VARCHAR(64),
                INDEX idx_ai_samples_created_at (created_at),
                INDEX idx_ai_samples_bot_profile (bot_profile_id),
                INDEX idx_ai_samples_opponent_archetype (opponent_archetype),
                INDEX idx_ai_samples_win_reason (win_reason)
            )
        `);

        await conn.query(`
            CREATE TABLE IF NOT EXISTS decks (
                id VARCHAR(255) PRIMARY KEY,
                user_id VARCHAR(255) NOT NULL,
                name VARCHAR(255) NOT NULL,
                cards LONGTEXT NOT NULL,
                created_at BIGINT,
                updated_at BIGINT,
                INDEX (user_id)
            )
        `);

        await conn.query(`
            CREATE TABLE IF NOT EXISTS deck_square_posts (
                id VARCHAR(50) PRIMARY KEY,
                source_deck_id VARCHAR(255),
                user_id VARCHAR(50) NOT NULL,
                author_name VARCHAR(100) NOT NULL,
                name VARCHAR(255) NOT NULL,
                cards LONGTEXT NOT NULL,
                tags LONGTEXT,
                description LONGTEXT,
                created_at BIGINT NOT NULL,
                updated_at BIGINT NOT NULL,
                INDEX (user_id),
                INDEX (created_at)
            )
        `);
        if (!(await columnExists(conn, 'deck_square_posts', 'tags'))) {
            await conn.query(`ALTER TABLE deck_square_posts ADD COLUMN tags LONGTEXT AFTER cards`);
        }
        if (!(await columnExists(conn, 'deck_square_posts', 'description'))) {
            await conn.query(`ALTER TABLE deck_square_posts ADD COLUMN description LONGTEXT AFTER tags`);
        }

        await conn.query(`
            CREATE TABLE IF NOT EXISTS deck_square_likes (
                post_id VARCHAR(50) NOT NULL,
                user_id VARCHAR(50) NOT NULL,
                created_at BIGINT NOT NULL,
                PRIMARY KEY (post_id, user_id)
            )
        `);

        await migrateUserCardsTable(conn);
        await conn.query(`
            CREATE TABLE IF NOT EXISTS ohr_grants (
                user_id VARCHAR(50) NOT NULL,
                card_id VARCHAR(50) NOT NULL,
                granted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (user_id, card_id)
            ) ENGINE=InnoDB
        `);
        await conn.query(`
            CREATE TABLE IF NOT EXISTS store_receipts (
                user_id VARCHAR(50) NOT NULL,
                request_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                pack_type VARCHAR(10) NOT NULL,
                pack_count INT NOT NULL,
                response LONGTEXT NOT NULL,
                purchased_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (user_id, request_id)
            ) ENGINE=InnoDB
        `);

        await conn.query(`
            CREATE TABLE IF NOT EXISTS pack_history (
                user_id VARCHAR(50) PRIMARY KEY,
                total_packs INT DEFAULT 0,
                packs_since_sr INT DEFAULT 0,
                packs_since_ur INT DEFAULT 0
            )
        `);

        await conn.query(`
            CREATE TABLE IF NOT EXISTS email_verification_codes (
                email VARCHAR(255) PRIMARY KEY,
                username VARCHAR(50) NOT NULL,
                code VARCHAR(6) NOT NULL,
                expires_at BIGINT NOT NULL,
                created_at BIGINT NOT NULL
            )
        `);

        await conn.query(`
            CREATE TABLE IF NOT EXISTS password_reset_codes (
                email VARCHAR(255) PRIMARY KEY,
                user_id VARCHAR(50) NOT NULL,
                code VARCHAR(6) NOT NULL,
                expires_at BIGINT NOT NULL,
                created_at BIGINT NOT NULL,
                INDEX idx_password_reset_codes_user_id (user_id)
            )
        `);

        await conn.query(`
            CREATE TABLE IF NOT EXISTS bug_cup_registrations (
                edition INT NOT NULL,
                user_id VARCHAR(50) NOT NULL,
                display_name VARCHAR(100) NOT NULL,
                deck_source_ids LONGTEXT NOT NULL,
                deck_names LONGTEXT NOT NULL,
                deck_cards LONGTEXT NOT NULL,
                deck_square_post_ids LONGTEXT NOT NULL,
                registered_at BIGINT NOT NULL,
                updated_at BIGINT NOT NULL,
                locked_at BIGINT,
                PRIMARY KEY (edition, user_id),
                INDEX idx_bug_cup_reg_edition (edition),
                INDEX idx_bug_cup_reg_registered_at (registered_at)
            )
        `);

        await conn.query(`
            CREATE TABLE IF NOT EXISTS bug_cup_matches (
                id VARCHAR(64) PRIMARY KEY,
                edition INT NOT NULL,
                phase VARCHAR(20) NOT NULL,
                round INT NOT NULL,
                player1_id VARCHAR(50) NOT NULL,
                player2_id VARCHAR(50),
                player1_deck_index INT,
                player2_deck_index INT,
                player1_ready BOOLEAN DEFAULT FALSE,
                player2_ready BOOLEAN DEFAULT FALSE,
                player1_ready_at BIGINT,
                player2_ready_at BIGINT,
                game_id VARCHAR(64),
                winner_id VARCHAR(50),
                result_status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
                scheduled_for BIGINT NOT NULL,
                created_at BIGINT NOT NULL,
                updated_at BIGINT NOT NULL,
                INDEX idx_bug_cup_matches_edition_phase_round (edition, phase, round),
                INDEX idx_bug_cup_matches_players (player1_id, player2_id),
                INDEX idx_bug_cup_matches_game (game_id)
            )
        `);

        await initIssueTables(conn);
        console.log("Database tables initialized.");
    } finally {
        if (conn) conn.release();
    }
};
