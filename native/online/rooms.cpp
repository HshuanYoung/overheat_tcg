#include "rooms.hpp"
#include "wire.hpp"
#include "session_pool.hpp"
#include "checkpoints.hpp"
#include <overheat/full.hpp>

#include <array>
#include <cstdlib>
#include <fstream>
#include <map>
#include <ostream>
#include <random>
#include <set>
#include <stdexcept>
#include <utility>
#ifdef OVERHEAT_COMPRESS_VIEWS
#include <zlib.h>
#endif

namespace overheat::online {
namespace {
using Id = std::uint64_t;
using Millis = std::int64_t;
constexpr Millis grace = 120000;
constexpr Millis host_limit = 30000;
constexpr std::size_t spectator_limit = 16;
constexpr std::size_t history_limit = 1024 * 1024;

struct User {
    Id socket = 0;
    bool compress_views = false;
    string device;
    string room;
    DeckRefs deck;
    Json receipt;
    Millis window = 0;
    Millis recent_until = 0;
    int count = 0;
};

// Independent streams for each already-redacted projection. No cross-seat
// dictionary, no login credentials and no dependency on a preceding frame.
Delivery view_frame(const User& user, const string& text) {
#ifdef OVERHEAT_COMPRESS_VIEWS
    if (user.compress_views && text.size() >= 512 && text.size() <= 2 * 1024 * 1024) {
        const auto size = static_cast<uLong>(text.size());
        uLongf bytes = compressBound(size);
        string compressed(4 + bytes, '\0');
        for (int i = 0; i < 4; ++i)
            compressed[i] = static_cast<char>((size >> (8 * i)) & 255);
        if (compress2(reinterpret_cast<Bytef*>(compressed.data() + 4), &bytes,
                      reinterpret_cast<const Bytef*>(text.data()), size, Z_BEST_SPEED) == Z_OK &&
            bytes + 4 < size) {
            compressed.resize(bytes + 4);
            return {user.socket,std::move(compressed),false,{},true};
        }
    }
#endif
    return {user.socket,text};
}

struct Room {
    string code, owner, host;
    bool match = false, listed = false, open = false, started = false;
    std::array<string, 2> players;
    std::set<string> spectators;
    std::map<string, Millis> missing;
    std::unique_ptr<FullSession> engine; // Public matchmaking only.
    std::future<Step> resolving;
    std::array<string, 3> views;
    int revision = 0, actor = 0;

    // A reconnecting host rebuilds from the last *published* input. Commands
    // interrupted before publication never enter the committed replay.
    Json start, pending;
    Json history = Json::array();
    std::size_t history_bytes = 0;
    Millis host_due = 0;
    bool restoring = false;
    Epoch began = 0;

    int seat(const string& user) const {
        if (user == players[0]) return 0;
        if (user == players[1]) return 1;
        return 2;
    }
    std::vector<string> members() const {
        std::vector<string> users(spectators.begin(), spectators.end());
        for (const auto& player : players) if (!player.empty()) users.push_back(player);
        return users;
    }
    Millis deadline() const {
        Millis first = 0;
        for (const auto& entry : missing)
            if (!first || entry.second < first) first = entry.second;
        return first;
    }
    const char* phase() const {
        if (!started) return "waiting";
        if (!missing.empty()) return "paused";
        if (!revision || restoring) return "starting";
        return "playing";
    }
};

Json error(const char* code, const char* msg) {
    return {{"op","error"},{"code",code},{"message",msg}};
}

std::map<string,string> read_tickets() {
    // When not in the local demo, use pre-provisioned test identities.
    // Never read an account name, rating, or role from the client's login.
    try {
        const char* path = std::getenv("OVERHEAT_TICKETS");
        if (!path || !*path) throw std::invalid_argument("missing");
        std::ifstream file(path, std::ios::binary);
        auto data = Json::parse(file);
        require(data.is_object() && !data.empty() && data.size() <= 1000);
        std::map<string,string> result;
        for (const auto& [name, value] : data.items()) {
            const auto token = value.get<string>();
            require(!name.empty() && name.size() <= 32 &&
                name.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-") == string::npos);
            require(token.size() == 64 && hex(token) && result.emplace(token,name).second);
        }
        return result;
    } catch (...) {
        throw std::runtime_error("Set OVERHEAT_TICKETS to a valid private ticket file");
    }
}
} // namespace

struct Rooms::State {
    Checkpoints disk;
    fs::path ticket_dir;
    std::map<string,string> tickets;
    std::map<Id,string> connections;
    std::map<string,User> users;
    std::map<string,Room> rooms;
    string waiting;
    std::random_device entropy;
    SessionPool pool;
    Millis now = 0;
    Millis next_warm = 0;
    std::size_t match_cap = 0;
    std::vector<Delivery> out;

    explicit State(std::ostream* demo) : disk(demo != nullptr) {
        if (!demo) {
            if (const auto* raw = std::getenv("OVERHEAT_MATCH_CAP")) {
                const string value(raw);
                require(!value.empty() && value.size() <= 2 &&
                        value.find_first_not_of("0123456789") == string::npos);
                match_cap = std::stoul(value);
                require(match_cap > 0 && match_cap <= 80);
            }
            ticket_dir = private_dir("OVERHEAT_TICKET_DIR");
            if (ticket_dir.empty()) tickets = read_tickets();
            if (disk.enabled()) {
                now = std::chrono::duration_cast<std::chrono::milliseconds>(
                    std::chrono::steady_clock::now().time_since_epoch()).count();
                disk.load([this](const Json& data, Epoch pulse) { restore(data,pulse); });
                // Pin interruption deadlines before accepting new connections.
                for (const auto& [code,r] : rooms) checkpoint(r);
            }
            return;
        }
        *demo << "Loopback only. Use a different test token for each client.\n";
        for (int i = 1; i <= 4; ++i) {
            string name = "guest" + std::to_string(i);
            string token;
            for (int j = 0; j < 64; ++j)
                token += "0123456789abcdef"[std::uniform_int_distribution<int>(0,15)(entropy)];
            if (!tickets.emplace(token,name).second) throw std::runtime_error("duplicate ticket");
            *demo << name << " " << token << '\n';
        }
    }

    void checkpoint(const Room& r) {
        if (!disk.enabled() || !r.started) return;
        const Epoch wall = epoch();
        Json deadlines = Json::object(), devices = Json::object();
        for (const auto& [user,due] : r.missing) deadlines[user] = wall + (due - now);
        for (const auto& p : r.players) devices[p] = users.at(p).device;
        const bool owner_watches = r.spectators.count(r.owner) != 0;
        if (owner_watches) devices[r.owner] = users.at(r.owner).device;
        disk.save(r.code,{{"schema",1},{"room",r.code},{"pack",string(FullSession::pack_version())},
            {"began",r.began},{"saved",wall},{"players",r.players},{"owner",r.owner},{"host",r.host},
            {"match",r.match},{"open",r.open},{"listed",r.listed},{"ownerWatches",owner_watches},
            {"revision",r.revision},{"actor",r.actor},{"devices",devices},{"missing",deadlines},
            {"start",r.start},{"history",r.history}});
    }
    void restore(const Json& data, Epoch pulse) {
        require(data.at("schema") == 1 && data.at("pack") == string(FullSession::pack_version()),
                "PACK","未结束的对局需要原版本规则");
        const auto code = str(data,"room",6);
        auto& r = rooms[code];
        r.code = code;
        r.players = data.at("players").get<std::array<string,2>>();
        r.owner = data.at("owner").get<string>();
        r.host = data.at("host").get<string>();
        r.match = data.at("match").get<bool>();
        r.open = data.at("open").get<bool>();
        r.listed = data.at("listed").get<bool>();
        r.began = data.at("began").get<Epoch>();
        r.started = r.restoring = true;
        r.revision = integer(data.at("revision"));
        r.actor = integer(data.at("actor"),0,1);
        r.start = data.at("start");
        r.history = data.at("history");
        r.history_bytes = r.history.dump().size();
        require(r.history.is_array() && r.start.at("op") == "start" && r.start.at("auto") == false);
        require(r.players[0] != r.players[1] && (r.match ? r.host.empty() : r.seat(r.host) < 2));
        if (data.at("ownerWatches").get<bool>()) r.spectators.insert(r.owner);
        const auto wall = epoch();
        const auto last_seen = std::max(pulse,data.at("saved").get<Epoch>());
        for (const auto& p : r.members()) {
            auto& u = users[p];
            require(!p.empty() && u.room.empty());
            u.room = r.code;
            u.device = str(data.at("devices"),p.c_str(),128);
            require(hex(u.device));
            const int seat = r.seat(p);
            if (seat == 2) continue;
            u.deck = r.start.at(seat == 0 ? "deck" : "opponent").get<DeckRefs>();
            require(validate_deck(u.deck) == DeckIssue::None);
            const Epoch due = data.at("missing").value(p,last_seen + grace);
            r.missing[p] = now + std::clamp<Epoch>(due-wall,0,grace);
        }
    }

    void send(Id id, const Json& msg, const char* closing = nullptr) {
        if (id) out.push_back({id,msg.dump(),closing != nullptr,closing ? closing : ""});
    }
    void tell(const string& user, const Json& msg) {
        send(users.at(user).socket,msg);
    }
    Room& create() {
        string code;
        do { code = std::to_string(std::uniform_int_distribution<int>(100000,999999)(entropy)); }
        while (rooms.count(code));
        auto& r = rooms[code];
        r.code = code;
        return r;
    }
    void status(const Room& r) {
        Json players = Json::array();
        for (const auto& p : r.players) {
            bool present = !p.empty();
            players.push_back({{"user",p},{"ready",present && !users.at(p).deck.empty()},
                               {"online",present && users.at(p).socket != 0}});
        }
        const auto deadline = r.deadline();
        Json msg = {{"op","room"},{"room",r.code},{"mode",r.match ? "match" : "friend"},
            {"state",r.phase()},{"owner",r.owner},{"host",r.host},{"openHands",r.open},
            {"listed",r.listed},{"players",players},{"spectators",r.spectators},
            {"remaining",deadline ? std::max<Millis>(0,(deadline-now+999)/1000) : 0}};
        for (const auto& name : r.members()) {
            msg["seat"] = r.seat(name);
            tell(name,msg);
        }
    }
    void view(const Room& r, const string& name) {
        const auto& user = users.at(name);
        const auto& text = r.views[r.seat(name)];
        if (user.socket && !text.empty()) out.push_back(view_frame(user,text));
    }
    void release(const string& name) {
        auto& u = users.at(name);
        u.room.clear();
        u.deck.clear();
    }
    void finish(Room& r, int winner, const string& reason) {
        if (disk.enabled() && r.started) {
            disk.finish(r.code,{{"schema",1},{"room",r.code},{"ended",epoch()},{"began",r.began},
                {"players",r.players},{"match",r.match},{"winner",winner},{"reason",reason},
                {"rated",false},{"revision",r.revision},{"pack",string(FullSession::pack_version())}});
        }
        Json msg = {{"op","end"},{"room",r.code},{"winner",winner},{"reason",reason},{"rated",false}};
        for (const auto& name : r.members()) {
            msg["seat"] = r.seat(name);
            auto& u = users.at(name);
            if (u.socket) tell(name,msg);
            else u.receipt = msg;
            release(name);
        }
        pool.retire(std::move(r.engine));
        rooms.erase(rooms.find(r.code));
    }
    void publish(Room& r, const Json& projections) {
        const auto& v = projections.at(0);
        const int winner = integer(v.at("rawWinner"),-1,1);
        const string reason = v.at("reason").get<string>();
        const bool done = v.at("done").get<bool>();
        const int actor = integer(v.at("rawActor"),0,1);
        const int revision = integer(v.at("revision"),1);
        std::array<string,3> frames;
        for (std::size_t i = 0; i < projections.size(); ++i) {
            Json packet = {{"op","view"},{"room",r.code},{"view",projections[i]}};
            frames.at(i) = packet.dump();
        }
        bool refresh = !r.revision || r.restoring;
        if (!r.pending.is_null()) {
            r.history_bytes += r.pending.dump().size() + 1;
            r.history.push_back(std::move(r.pending));
            r.pending = nullptr;
        }
        r.views = std::move(frames);
        r.actor = actor;
        r.revision = revision;
        r.host_due = 0;
        r.restoring = false;
        if (!done) checkpoint(r);
        if (refresh) status(r);
        for (const auto& name : r.members()) view(r,name);
        if (done) finish(r,winner,reason);
    }
    void resolved(Room& r) {
        try {
            auto result = r.resolving.get();
            r.engine = std::move(result.engine);
            if (result.views.empty()) {
                r.pending = nullptr;
                if (!r.revision || r.restoring) finish(r,-1,"RULE_ERROR");
                else tell(r.players[r.actor],error("ILLEGAL","操作不符合当前局面，请重新选择"));
                return;
            }
            if (r.restoring && r.revision)
                require(result.views.at(0).at("revision") == r.revision &&
                        result.views.at(0).at("rawActor") == r.actor && result.views.at(0).at("done") == false);
            publish(r,result.views);
        } catch (...) {
            finish(r,-1,"RULE_ERROR");
        }
    }
    void bootstrap(Room& r) {
        r.pending = nullptr;
        r.restoring = true;
        r.host_due = now + host_limit;
        status(r);
        tell(r.host,{{"op","host_start"},{"room",r.code},{"start",r.start},
                     {"history",r.history},{"openHands",r.open}});
    }
    void begin(Room& r) {
        r.started = true;
        r.began = epoch();
        Json init = {{"op","start"},{"auto",false},
            {"seed",std::uniform_int_distribution<int>(1,2147483646)(entropy)},
            {"order",std::uniform_int_distribution<int>(0,1)(entropy) ? "first" : "second"},
            {"deck",users.at(r.players[0]).deck},{"opponent",users.at(r.players[1]).deck}};
        r.start = std::move(init);
        if (!r.match) r.host = r.seat(r.owner) == 2 ? r.players[0] : r.owner;
        checkpoint(r);
        if (r.match) {
            status(r);
            try { r.resolving = pool.resolve(nullptr,r.start); }
            catch (...) { finish(r,-1,"RULE_ERROR"); }
        } else {
            bootstrap(r);
        }
    }

    void login(Id id, const Json& request) {
        require(!connections.count(id),"LOGIN","此连接已经登录");
        const auto token = str(request,"token");
        require(str(request,"pack") == FullSession::pack_version(),"PACK","两端规则版本不一致");
        const string device = str(request,"device",128);
        require(hex(device),"DEVICE","设备标识无效");
        string name;
        if (!ticket_dir.empty()) name = redeem(ticket_dir,token,device);
        else {
            const auto found = tickets.find(token);
            require(found != tickets.end(),"AUTH","测试令牌无效");
            name = found->second;
        }
        auto& u = users[name];
        if (!u.room.empty()) {
            const auto& r = rooms.at(u.room);
            require(!r.started || r.match || u.device == device,
                    "ORIGINAL_DEVICE","好友对局仅支持原设备重连");
        }
        if (u.socket) {
            connections.erase(u.socket);
            send(u.socket,{{"op","kicked"}},"KICKED");
        }
        connections.emplace(id,name);
        u.socket = id;
        u.compress_views = request.contains("viewEncoding") && request.at("viewEncoding") == "zlib-v1";
        u.device = device;
        tell(name,{{"op","welcome"},{"user",name},{"pack",string(FullSession::pack_version())}});
        if (!u.receipt.is_null()) {
            tell(name,u.receipt);
            u.receipt = nullptr;
        } else if (!u.room.empty()) {
            auto& r = rooms.at(u.room);
            r.missing.erase(name);
            checkpoint(r);
            // Rebuild a public VM lazily. Never allocate all inactive VMs
            // in a burst after a restart on the two-core staging server.
            if (r.match && r.restoring && !r.resolving.valid()) {
                try { r.resolving = pool.resolve(nullptr,r.start,r.history); }
                catch (...) { finish(r,-1,"RULE_ERROR"); return; }
            }
            if (r.started && r.host == name) bootstrap(r);
            else { status(r); view(r,name); }
        } else if (waiting == name) tell(name,{{"op","queued"}});
        else {
            u.recent_until = now + 45000;
            tell(name,{{"op","lobby"}});
        }
    }
    void enter(Room& r, const string& name, bool watch) {
        if (watch) {
            require(r.spectators.size() < spectator_limit,"FULL","观战席已满");
            r.spectators.insert(name);
        } else {
            require(!r.started,"STARTED","该房间已开局");
            auto& slot = r.players[r.players[0].empty() ? 0 : 1];
            require(slot.empty(),"FULL","对战席已满");
            slot = name;
        }
        users.at(name).room = r.code;
        users.at(name).recent_until = 0;
        status(r);
        view(r,name);
    }
    void queue(const string& name, const Json& request) {
        require(!match_cap || matches() < match_cap,"BUSY","对战席已满，请稍后重试");
        auto& user = users.at(name);
        user.deck = locked_deck(request);
        user.recent_until = 0;
        if (waiting.empty()) {
            waiting = name;
            tell(name,{{"op","queued"}});
            return;
        }
        auto& r = create();
        r.match = true;
        r.players = {waiting,name};
        user.room = users.at(waiting).room = r.code;
        waiting.clear();
        begin(r);
    }
    void list(const string& name) {
        Json items = Json::array();
        for (const auto& [code,r] : rooms) {
            if (r.match || !r.listed) continue;
            items.push_back({{"room",code},{"owner",r.owner},{"openHands",r.open},
                {"players",int(!r.players[0].empty()) + int(!r.players[1].empty())},
                {"started",r.started}});
        }
        tell(name,{{"op","list"},{"rooms",items}});
    }
    void remove(Room& r, const string& name) {
        const auto seat = r.seat(name);
        if (!r.started && r.owner == name) {
            finish(r,-1,"CLOSED");
            return;
        }
        if (seat == 2) r.spectators.erase(name);
        else r.players[seat].clear();
        release(name);
        checkpoint(r);
        tell(name,{{"op","lobby"}});
        status(r);
    }
    void lost(Id id) {
        auto it = connections.find(id);
        if (it == connections.end()) return;
        const string name = it->second;
        connections.erase(it);
        auto& user = users.at(name);
        user.socket = 0;
        if (waiting == name) {
            waiting.clear();
            user.deck.clear();
        }
        if (user.room.empty()) return;
        auto& r = rooms.at(user.room);
        if (!r.started || (r.seat(name) == 2 && name != r.owner)) {
            remove(r,name);
        } else if (r.seat(name) < 2) {
            r.missing.emplace(name,now + grace);
            checkpoint(r);
            if (r.host == name) {
                r.host_due = 0;
                r.pending = nullptr;
                r.restoring = true;
            }
            status(r);
        } else status(r); // A spectating owner's network never stalls gameplay.
    }
    void host_response(Room& r, const string& name, const Json& req, bool reject) {
        require(!r.match && r.host == name,"HOST","只有本局托管端可以提交局面");
        const int base = integer(req.at("base"));
        require(r.host_due && (r.restoring ? base == 0 : base == r.revision && !r.pending.is_null()),
                "STALE","托管结果已过期");
        if (reject) {
            if (r.restoring) { finish(r,-1,"RULE_ERROR"); return; }
            r.pending = nullptr;
            r.host_due = 0;
            tell(r.players[r.actor],error("ILLEGAL","操作不符合当前局面，请重新选择"));
            return;
        }
        const auto& views = req.at("views");
        check_publication(views,r.open);
        int next = integer(views.at(0).at("revision"),1);
        if (r.restoring && r.revision) {
            require(next == r.revision && views[0].at("rawActor") == r.actor &&
                    views[0].at("done") == false,"REPLAY","重放版本不一致");
        } else require(next > r.revision,"STALE","托管局面未前进");
        publish(r,views);
    }
    void act(Room& r, const string& name, const Json& req) {
        require(r.missing.empty() && !r.restoring && r.revision && !r.host_due && !r.resolving.valid(),
                "PAUSED","对局暂停或正在等待托管端");
        require(r.seat(name) == r.actor,"TURN","还没轮到你操作");
        const auto command = action(req);
        require(command.at("revision") == r.revision,"STALE","操作已过期，请按最新局面操作");
        if (r.history_bytes + command.dump().size() > history_limit) {
            finish(r,-1,"RULE_ERROR");
            return;
        }
        if (!r.match || disk.enabled()) r.pending = command;
        if (r.match) {
            try { r.resolving = pool.resolve(std::move(r.engine),command); }
            catch (...) { finish(r,-1,"RULE_ERROR"); }
            return;
        }
        r.host_due = now + host_limit;
        tell(r.host,{{"op","host_act"},{"room",r.code},{"action",command}});
    }
    void process(Id id, const Json& req) {
        const auto op = str(req,"op",24);
        if (op == "login") { login(id,req); return; }
        const auto it = connections.find(id);
        require(it != connections.end(),"LOGIN","请先登录");
        const auto& name = it->second;
        auto& u = users.at(name);
        if (now - u.window >= 1000) { u.window = now; u.count = 0; }
        require(++u.count <= 120,"SLOW","操作过于频繁，请稍后重试");
        if (op == "list") { list(name); return; }
        if (op == "cancel") {
            require(waiting == name,"QUEUE","你没有在排队");
            waiting.clear();
            u.deck.clear();
            tell(name,{{"op","lobby"}});
            return;
        }
        require(waiting != name,"QUEUE","请先退出匹配队列");
        if (op == "queue" || op == "create" || op == "join") {
            require(u.room.empty(),"BUSY","请先离开当前房间");
            if (op == "queue") { queue(name,req); return; }
            const bool watch = req.value("watch",false);
            if (op == "create") {
                const bool listed = req.value("listed",false);
                const bool open = req.value("openHands",false);
                auto& r = create();
                r.owner = name;
                r.open = open;
                r.listed = listed;
                enter(r,name,watch);
            } else {
                auto room = rooms.find(str(req,"room",6));
                require(room != rooms.end() && !room->second.match,"UNKNOWN","找不到此好友房");
                enter(room->second,name,watch);
            }
            return;
        }
        require(!u.room.empty(),"LOBBY","当前不在房间内");
        auto& r = rooms.at(u.room);
        if (req.contains("room")) require(req.at("room") == r.code,"STALE","房间已变更");
        const int seat = r.seat(name);
        if (op == "leave") {
            require(!r.started || seat == 2,"ACTIVE","进行中的对局请使用认输");
            remove(r,name);
        } else if (!r.started) {
            if (op == "settings" || op == "kick") {
                require(r.owner == name,"OWNER","仅房主可管理房间");
                if (op == "kick") {
                    auto other = str(req,"user",32);
                    require(other != name && users.count(other) && users.at(other).room == r.code);
                    remove(r,other);
                    return;
                }
                const bool open = req.value("openHands",r.open);
                const bool listed = req.value("listed",r.listed);
                if (open != r.open || listed != r.listed) {
                    r.open = open;
                    r.listed = listed;
                    for (const auto& p : r.players) if (!p.empty()) users.at(p).deck.clear();
                }
                status(r);
                return;
            }
            require(seat < 2 && (op == "ready" || op == "unready"),"WAITING","等待双方玩家准备");
            if (op == "ready") {
                require(u.deck.empty(),"LOCKED","牌组已锁定，请先取消准备");
                u.deck = locked_deck(req);
            } else u.deck.clear();
            const auto& other = r.players[1-seat];
            if (!u.deck.empty() && !other.empty() && !users.at(other).deck.empty()) begin(r);
            else status(r);
        } else {
            require(req.contains("room"),"STALE","请指定当前房间");
            if (op == "publish" || op == "reject") host_response(r,name,req,op == "reject");
            else if (op == "act") act(r,name,req);
            else if (op == "surrender") {
                require(seat < 2,"SPECTATOR","观战者不能认输");
                require(r.revision && r.missing.empty() && !r.restoring && !r.resolving.valid(),
                        "PAUSED","请等待对局恢复或结算完成");
                finish(r,1-seat,"SURRENDER");
            } else throw Rejected{"ACTIVE","正在对战，无法执行此操作"};
        }
    }
    std::size_t matches() const {
        return std::count_if(rooms.begin(),rooms.end(),[](const auto& entry) {return entry.second.match;});
    }
    void expire(Millis time) {
        if (disk.failed()) throw std::runtime_error("storage unavailable");
        now = std::max(now,time);
        if (match_cap && now >= next_warm) {
            next_warm = now + 250;
            std::size_t lobby = 0;
            for (const auto& [id,name] : connections) {
                const auto& u = users.at(name);
                if (u.room.empty() && u.recent_until > now) ++lobby;
            }
            pool.reserve(std::min(lobby/2,match_cap-std::min(matches(),match_cap)));
        }
        if (disk.enabled() && !rooms.empty()) disk.pulse(epoch());
        for (auto it = rooms.begin(); it != rooms.end();) {
            auto& room = (it++)->second;
            const auto deadline = room.deadline();
            if (deadline && now >= deadline) finish(room,-1,"TIMEOUT");
            else if (room.host_due && now >= room.host_due) finish(room,-1,"RULE_ERROR");
            else if (room.resolving.valid() &&
                     room.resolving.wait_for(std::chrono::seconds(0)) == std::future_status::ready)
                resolved(room);
        }
    }
    std::vector<Delivery> collect() {
        if (disk.failed()) throw std::runtime_error("storage unavailable");
        return std::exchange(out,{});
    }
};

Rooms::Rooms() : state_(std::make_unique<State>(nullptr)) {}
Rooms::Rooms(std::ostream& demo) : state_(std::make_unique<State>(&demo)) {}
Rooms::~Rooms() = default;

std::vector<Delivery> Rooms::receive(Id id, std::string_view text, Millis now) {
    auto& s = *state_;
    s.expire(now);
    auto fail = [&](const char* code, const char* message) {
        s.send(id,error(code,message),s.connections.count(id) ? nullptr : code);
    };
    try {
        require(s.connections.count(id) || text.size() <= 1024);
        s.process(id,parse(text));
    } catch (const Rejected& e) { fail(e.code,e.message); }
    catch (const Json::exception&) { fail("BAD_REQUEST","请求格式错误"); }
    catch (const std::exception&) { fail("INTERNAL","服务处理失败"); }
    return s.collect();
}
std::vector<Delivery> Rooms::disconnect(Id id, Millis now) {
    state_->expire(now);
    state_->lost(id);
    return state_->collect();
}
std::vector<Delivery> Rooms::tick(Millis now) {
    state_->expire(now);
    return state_->collect();
}
} // namespace overheat::online
