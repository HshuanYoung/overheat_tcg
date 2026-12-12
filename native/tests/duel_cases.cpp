#include "duel.hpp"
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <stdexcept>

using namespace overheat;
using namespace overheat::core;

namespace {
void expect(bool condition, const char* message) {
    if (!condition) throw std::runtime_error(message);
}

// Keep the real starter identities. Sort the deck so the next draw is predictable.
// Human ids 1/5/9 have power 1000/2500/3500, 21 is Escape, 25 is blue,
// 45 is a green crystal and 49 costs 5. The opponent uses the same ids + 50.
Duel table(Phase phase = Phase::Main, int active = 0) {
    Duel d(7);
    d.phase = phase;
    d.turn = active ? 2 : 3;
    d.active = active;
    for (auto& side : d.sides) {
        side.deck.insert(side.deck.end(), side.hand.begin(), side.hand.end());
        side.hand.clear();
        std::sort(side.deck.begin(), side.deck.end());
    }
    return d;
}

void put(Duel& d, Selection Side::*zone, const Selection& ids) {
    for (Id id : ids) {
        auto& side = d.sides[owner(id)];
        auto it = std::find(side.deck.begin(), side.deck.end(), id);
        expect(it != side.deck.end(), "invalid fixture card");
        side.deck.erase(it);
        (side.*zone).push_back(id);
        if (zone == &Side::units) d.status[id] = {1, false};
    }
}

void leave(Side& side, std::size_t count) {
    expect(side.deck.size() >= count, "invalid fixture deck size");
    auto end = side.deck.end() - static_cast<std::ptrdiff_t>(count);
    side.grave.insert(side.grave.end(), side.deck.begin(), end);
    side.deck.erase(side.deck.begin(), end);
}

// Pause after attack declaration. No policy decision is needed to create this position.
Duel combat(const Selection& attackers, Id defender = 0) {
    auto d = table(defender ? Phase::Counter : Phase::Defense, owner(attackers.front()));
    put(d, &Side::units, attackers);
    d.attackers = attackers;
    for (Id id : attackers) d.status[id].exhausted = true;
    if (defender) {
        put(d, &Side::units, {defender});
        d.defender = defender;
        d.status[defender].exhausted = true;
        d.proposed = d.active == 1;
    }
    return d;
}
} // namespace

void check_duel_cases() {
    const Rules rules;
    int passed = 0;
    auto test = [&](const char* name, auto body) {
        try {
            body();
            ++passed;
        } catch (const std::exception& e) {
            throw std::runtime_error(std::string("duel / ") + name + " / " + e.what());
        }
    };
    auto play = [&](Duel& d, const Selection& ids) {
        d.verify();
        const auto revision = d.revision;
        d.apply(rules, ids);
        d.verify();
        expect(d.revision == revision + 1, "one revision per human choice");
        if (ids != Selection{Cancel} && ids != Selection{Return})
            expect(!d.history.empty() && d.history.back() == ids, "accepted choice missing from history");
    };
    // Session owns rollback. A rejected low-level command is tested on a copy.
    auto reject = [&](Duel d, const Selection& ids) {
        d.verify();
        try { d.apply(rules, ids); }
        catch (const std::invalid_argument&) { return; }
        throw std::runtime_error("invalid choice accepted");
    };

    test("opening and first turn", [&] {
        Duel d(7), other(7);
        for (int i : {0, 1}) {
            const auto& s = d.sides[i];
            expect(s.hand.size() == 4 && s.deck.size() == 46, "opening counts");
            expect(s.hand == other.sides[i].hand && s.deck == other.sides[i].deck, "unstable shuffle");
        }
        const auto hand = d.sides[0].hand, deck = d.sides[0].deck;
        play(d, {First});
        expect(d.phase == Phase::Swap, "missing mulligan");
        reject(d, {hand[0], hand[0]});
        reject(d, {deck[0]});
        play(d, {});
        expect(d.phase == Phase::Main && d.turn == 1 && !d.active, "first turn");
        expect(d.sides[0].hand == hand && d.sides[0].deck == deck, "keep must not shuffle or draw");
        reject(d, {Fight});
    });
    test("mulligan and second player draw", [&] {
        Duel d(13);
        const auto hand = d.sides[0].hand, deck = d.sides[0].deck;
        play(d, {Second});
        play(d, {hand[3], hand[1]});
        const auto& s = d.sides[0];
        expect(d.turn == 2 && !d.active && d.offer(rules).allows(Fight), "second turn");
        expect(s.hand.size() == 5 && s.deck.size() == 45, "second player draws exactly one");
        expect(Selection(s.hand.begin(), s.hand.begin()+4) == Selection{hand[0],hand[2],deck[0],deck[1]},
               "swap from front, preserve unselected cards");
    });
    test("payment limits and cancellation", [&] {
        auto d = table();
        put(d, &Side::hand, {49,45,41,9});
        put(d, &Side::units, {1,5,25});
        d.status[25].exhausted = true;
        put(d, &Side::back, {10,11,12,13,14,15,16,17});
        const auto before = d.sides[0];
        play(d, {49});
        expect(d.phase == Phase::Crystal && d.offer(rules).options == Selection{45}, "crystal filtering");
        reject(d, {});   // Two taps and one erosion cannot cover 5 AC.
        reject(d, {49}); // Cannot pay with the pending card.
        reject(d, {9});  // Wrong color.
        reject(d, {41}); // Right color, no crystal.
        play(d, {45});
        expect(d.phase == Phase::Tap && d.offer(rules).min == 1 && d.offer(rules).max == 2, "tap bounds");
        reject(d, {});
        reject(d, {25});
        reject(d, {1,1});
        play(d, {Cancel});
        const auto& s = d.sides[0];
        expect(d.phase == Phase::Main && !d.pending && !d.crystal && s.hand == before.hand &&
               s.deck == before.deck && s.grave.empty() && !d.status[1].exhausted, "payment leaked on cancel");
        play(d, {49});
        play(d, {45});
        play(d, {1});
        expect(s.grave == Selection{45} && s.front == Selection{before.deck.back()} && s.erosion() == 9,
               "5 AC = 3 crystal + 1 tap + 1 erosion");
        expect(d.status[1].exhausted && d.fresh(49) && !d.status[49].exhausted, "payment or entry state");
        play(d, {Fight});
        expect(d.offer(rules).options == Selection{5}, "fresh or exhausted attacker");
        reject(d, {49});
        reject(d, {1});
    });
    // Same two payment paths per printing as verifyUnits in script/p2-starter-deck.mts.
    const Duel starter_game(7);
    for (Id id = 1; id <= 50; id += static_cast<Id>(starter_game.face(id).count)) {
        const auto& unit = starter_game.face(id);
        if (std::string_view(unit.type) != "UNIT") continue;
        for (bool use_crystal : {false, true}) {
            const auto name = std::string(unit.ref) + (use_crystal ? " with crystal" : " erosion only");
            test(name.c_str(), [&] {
                auto d = table();
                const auto& s = d.sides[0];
                put(d, &Side::hand, {id});
                Selection payment;
                if (use_crystal) {
                    auto it = std::find_if(s.deck.begin(), s.deck.end(), [&](Id candidate) {
                        const auto& c = starter_game.face(candidate);
                        return c.feijing && std::string_view(c.color) == unit.color;
                    });
                    expect(it != s.deck.end(), "no matching crystal in starter");
                    payment = {*it};
                    put(d, &Side::hand, payment);
                }
                const auto cost = std::max(0, unit.cost - (use_crystal ? 3 : 0));
                const Selection top(s.deck.rbegin(), s.deck.rbegin() + cost);
                play(d, {id});
                if (use_crystal) play(d, payment);
                if (cost) play(d, {});
                expect(d.phase == Phase::Main && s.units == Selection{id} && d.fresh(id) &&
                       !d.status[id].exhausted && s.hand.empty(), "unit entry");
                expect(s.grave == payment && s.front == top && s.back.empty(), "wrong AC payment");
            });
        }
    }
    test("new unit can pay for another unit", [&] {
        auto d = table();
        put(d, &Side::hand, {5,1,25});
        play(d, {5});
        play(d, {1});
        const auto& s = d.sides[0];
        play(d, {25});
        play(d, {5});
        expect(s.units == Selection{5,25} && d.fresh(5) && d.status[5].exhausted &&
               s.front == Selection{50}, "fresh unit unable to supply 1 AC");
    });
    test("unpayable costs and full field", [&] {
        auto d = table();
        put(d, &Side::hand, {25});
        leave(d.sides[0], 1);
        reject(d, {25});
        d = table();
        put(d, &Side::hand, {25});
        put(d, &Side::back, {1,2,3,4,5,6,7,8});
        reject(d, {25});
        d = table();
        put(d, &Side::hand, {25});
        put(d, &Side::units, {1,5,9,13,17,29});
        reject(d, {25});
    });
    test("attack declaration and direct damage", [&] {
        auto d = table();
        put(d, &Side::units, {1,5,9});
        play(d, {Fight});
        reject(d, {});
        reject(d, {1,1});
        reject(d, {1,5,9});
        play(d, {Return});
        expect(!d.status[1].exhausted && !d.status[5].exhausted, "cancel tapped an attacker");
        play(d, {Fight});
        play(d, {1,5});
        expect(d.phase == Phase::Main && d.attackers.empty() && d.status[1].exhausted &&
               d.status[5].exhausted, "alliance cleanup");
        expect(d.sides[1].front == Selection{100,99,98}, "alliance damage, not power");
        play(d, {Fight});
        expect(d.offer(rules).options == Selection{9}, "attacker can attack twice");
        play(d, {9});
        expect(d.sides[1].front == Selection{100,99,98,97}, "second attack");
    });

    struct Contest {
        const char* name;
        Selection attacking;
        Id blocking;
        Selection lost;
        bool blocker_lost;
    };
    const Contest contests[] = {
        {"weaker attacker",      {1},   55, {1},   false},
        {"equal strength",       {5},   55, {5},   true},
        {"stronger attacker",    {9},   55, {},    true},
        {"weaker alliance",      {1,2}, 55, {1,2}, false},
        {"equal alliance",       {1,2}, 75, {1,2}, true},
        {"both beat blocker",    {5,9}, 51, {},    true},
        {"only first stronger",  {9,5}, 55, {5},   true},
        {"only second stronger", {1,9}, 55, {1},   true}
    };
    for (const auto& c : contests) test(c.name, [&] {
        auto d = combat(c.attacking, c.blocking);
        play(d, {Pass});
        const auto& b = d.sides[1];
        expect(d.phase == Phase::Main && !d.defender && d.attackers.empty(), "battle not cleared");
        expect(d.sides[0].grave == c.lost && has(b.grave,c.blocking) == c.blocker_lost, "wrong casualties");
        expect(b.front.empty() && b.deck.size() == 49, "blocked attack dealt damage");
    });
    test("defender selects alliance casualty", [&] {
        auto d = combat({51,55});
        put(d, &Side::units, {5,9});
        d.status[9].exhausted = true;
        reject(d, {9});
        play(d, {5});
        expect(d.phase == Phase::Casualty && d.actor == 0 && d.offer(rules).options == Selection{51,55},
               "wrong choice or priority");
        reject(d, {5});
        reject(d, {51,55});
        for (Id id : {51u,55u}) {
            auto branch = d;
            play(branch, {id});
            expect(branch.sides[0].grave == Selection{5} && branch.sides[1].grave == Selection{id},
                   "selected casualty ignored");
        }
    });
    test("escape requires participation", [&] {
        auto d = combat({55});
        put(d, &Side::units, {1});
        put(d, &Side::hand, {21});
        reject(d, {21});
        auto pending = d;
        pending.phase = Phase::Counter;
        pending.proposed = true;
        reject(pending, {21});
        play(d, {});
        expect(d.sides[0].front == Selection{50,49} && has(d.sides[0].hand,21),
               "declined defense offered escape or prevented damage");
    });
    test("escape supply and defense", [&] {
        auto d = combat({59});
        put(d, &Side::units, {5});
        put(d, &Side::hand, {21});
        play(d, {5});
        expect(d.phase == Phase::Counter && d.proposed && d.status[5].exhausted &&
               d.offer(rules).options == Selection{21}, "exhausted yellow defender must supply color");
        play(d, {21});
        expect(d.sides[0].grave == Selection{21} && d.sides[0].units == Selection{5} &&
               d.sides[0].front.empty() && d.sides[1].units == Selection{59}, "escape failed");
        expect(d.turn == 3 && !d.status[5].exhausted && d.status[59].exhausted, "reset wrong side");
        d = combat({59},25);
        put(d, &Side::front, {1});
        put(d, &Side::hand, {21});
        reject(d, {21}); // Yellow erosion cannot supply color for a blue defender.
    });
    test("attacker escape and chain order", [&] {
        auto d = combat({1},59);
        put(d, &Side::hand, {21});
        play(d, {21});
        expect(d.phase == Phase::Main && d.sides[0].grave == Selection{21} &&
               d.status[1].exhausted && d.status[59].exhausted, "escape reset combatants");
        d = combat({1},59);
        // Both players responded twice. It is the human's turn to pass.
        for (Id id : {21u,71u,22u,72u}) {
            auto& deck = d.sides[owner(id)].deck;
            auto it = std::find(deck.begin(), deck.end(), id);
            expect(it != deck.end(), "missing escape in fixture");
            deck.erase(it);
            d.chain.push_back(id);
        }
        play(d, {Pass});
        expect(d.chain.empty() && d.sides[0].grave == Selection{22,21} &&
               d.sides[1].grave == Selection{72,71}, "resolve once in reverse order");
    });
    test("erosion alternatives", [&] {
        auto d = table(Phase::Erosion);
        put(d, &Side::front, {1,2,3});
        put(d, &Side::back, {4});
        auto discard = d;
        play(discard, {});
        const auto& a = discard.sides[0];
        expect(a.front.empty() && a.back == Selection{4} && a.grave == Selection{1,2,3} &&
               a.deck == d.sides[0].deck, "discard all");
        reject(d, {4});
        reject(d, {1,2});
        play(d, {2});
        const auto& c = d.sides[0];
        expect(c.front.empty() && c.back == Selection{4,50} && c.hand == Selection{2} &&
               c.grave == Selection{1,3}, "recover one and add face down");
    });
    test("tenth face down", [&] {
        auto d = table(Phase::Erosion);
        put(d, &Side::back, {1,2,3,4,5,6,7,8,9});
        put(d, &Side::front, {10});
        auto empty = d;
        leave(empty.sides[0], 0);
        play(empty, {10});
        expect(empty.phase == Phase::Main && !empty.sides[0].goddess() &&
               empty.sides[0].back.size() == 9, "empty deck should skip face down");
        play(d, {10});
        expect(d.done() && d.winner == 1 && d.sides[0].back.size() == 10 &&
               d.sides[0].hand == Selection{10}, "loss must be immediate");
        reject(d, {End});
    });
    test("goddess applies to next hit", [&] {
        auto d = table(Phase::Attack);
        put(d, &Side::units, {49,5});
        put(d, &Side::back, {51,52,53,54,55,56,57,58,59});
        play(d, {49});
        const auto& target = d.sides[1];
        expect(target.goddess() && target.front == Selection{100} && target.grave == Selection{99,98},
               "first hit should split at ten without doubling");
        play(d, {Fight});
        play(d, {5});
        expect(target.grave == Selection{99,98,97,96,95,94} && target.front == Selection{100},
               "next hit should double into grave");
    });
    test("damage and draw exhaustion", [&] {
        auto d = table(Phase::Attack);
        put(d, &Side::units, {49});
        leave(d.sides[1], 3);
        auto short_deck = d;
        leave(short_deck.sides[1], 2);
        auto before = short_deck.sides[1].deck;
        play(short_deck, {49});
        expect(short_deck.done() && short_deck.winner == 0 && short_deck.sides[1].deck == before &&
               short_deck.sides[1].front.empty(), "lethal damage must not partially move cards");
        play(d, {49});
        expect(!d.done() && d.sides[1].deck.empty() && d.sides[1].front.size() == 3, "exact damage");
        play(d, {End});
        expect(d.done() && d.winner == 0 && d.turn == 4, "draw loss before erosion");
    });
    test("discard to six", [&] {
        auto d = table();
        put(d, &Side::hand, {1,2,3,4,5,6,7,8});
        play(d, {End});
        expect(d.phase == Phase::Discard && d.turn == 3, "discard before changing turn");
        reject(d, {1});
        reject(d, {1,2,3});
        play(d, {1,2});
        expect(d.turn == 5 && d.sides[0].grave == Selection{1,2} &&
               d.sides[0].hand == Selection{3,4,5,6,7,8,50}, "discard then draw");
    });
    test("surrender", [&] {
        auto d = combat({59},5);
        play(d, {Surrender});
        expect(d.done() && d.winner == 1 && d.attackers.empty() && !d.defender, "surrender in combat");
        reject(d, {Pass});
    });
    std::cout << "PASS " << passed << " P2 duel cases\n";
}
