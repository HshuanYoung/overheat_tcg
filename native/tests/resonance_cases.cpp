#include "duel.hpp"
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <stdexcept>

using namespace overheat;
using namespace overheat::core;

namespace {
// First instance for each printing in script/p3-resonance.mts. Opposing ids add 50.
constexpr Id singer=1, organ=4, hawk=7, charity=10, prophet=13, cavalry=16, pursuit=19,
             mammoth=22, escape=25, red=27, miner=31, green=35, blue=39, yellow=43;

void expect(bool ok, const char* detail) {
    if (!ok) throw std::runtime_error(detail);
}

Duel table(bool second = false) {
    Duel d(7, Preset::Resonance);
    if (second) d.apply(Rules(), {Second});
    d.phase = Phase::Main;
    d.active = 0;
    d.turn = second ? 4 : 3;
    for (auto& s : d.sides) {
        s.deck.insert(s.deck.end(), s.hand.begin(), s.hand.end());
        s.hand.clear();
        std::sort(s.deck.begin(), s.deck.end());
    }
    return d;
}

void give_opponent_story(Duel& d) {
    // Avoid unrelated AI actions during a full turn transition.
    auto& deck = d.sides[1].deck;
    auto it = std::find(deck.begin(), deck.end(), escape+50);
    expect(it != deck.end(), "missing story");
    std::iter_swap(it, deck.end()-1);
}

void put(Duel& d, Selection Side::*zone, const Selection& ids) {
    for (Id id : ids) {
        auto& s = d.sides[owner(id)];
        auto it = std::find(s.deck.begin(), s.deck.end(), id);
        expect(it != s.deck.end(), "duplicate fixture instance");
        s.deck.erase(it);
        (s.*zone).push_back(id);
        if (zone == &Side::units) d.status[id] = {1, false};
    }
}

void back(Duel& d, int n) {
    for (int i = 0; i < n; ++i) put(d, &Side::back, {41u + static_cast<Id>(i)});
}

void leave(Side& s, std::size_t count = 0) {
    expect(s.deck.size() >= count, "bad deck size");
    auto end = s.deck.end() - static_cast<std::ptrdiff_t>(count);
    s.grave.insert(s.grave.end(), s.deck.begin(), end);
    s.deck.erase(s.deck.begin(), end);
}

// Start with the participants already tapped to keep AI defense policy out of power tests.
Duel blocked(const Selection& attackers, Id defender) {
    auto d = table();
    put(d, &Side::units, attackers);
    put(d, &Side::units, {defender});
    d.attackers = attackers;
    d.defender = defender;
    for (Id id : attackers) d.status[id].exhausted = true;
    d.status[defender].exhausted = true;
    d.phase = Phase::Counter;
    return d;
}
} // namespace

void check_resonance_cases() {
    const Rules rules;
    int passed = 0;
    auto test = [&](const std::string& name, auto body) {
        try {
            body();
            ++passed;
        } catch (const std::exception& error) {
            throw std::runtime_error("resonance / " + name + " / " + error.what());
        }
    };
    auto play = [&](Duel& d, const Selection& ids) {
        d.verify();
        d.apply(rules, ids);
        d.verify();
    };
    auto reject = [&](Duel d, const Selection& ids) {
        d.verify();
        try { d.apply(rules, ids); }
        catch (const std::invalid_argument&) { return; }
        throw std::runtime_error("invalid selection accepted");
    };
    auto activate = [&](Duel& d, Id id, const Selection& targets) {
        play(d, {id});
        expect(d.phase == Phase::Effect, "missing activation choice");
        play(d, targets);
    };

    test("grave targets, cancellation and per-instance limit", [&] {
        auto d = table();
        put(d, &Side::units, {singer,singer+1,organ});
        d.status[singer].exhausted = true;
        put(d, &Side::grave, {green+50});
        reject(d, {singer});
        put(d, &Side::grave, {green, green+1, escape});
        play(d, {singer});
        const auto q = d.offer(rules);
        expect(q.min == 1 && q.max == 1 && q.options == d.sides[0].grave, "own grave only");
        reject(d, {});
        reject(d, {green+50});
        reject(d, {singer});
        reject(d, {green,green+1});
        play(d, {Cancel});
        expect(d.sides[0].exile.empty() && d.sides[0].grave == q.options, "cancel consumed target");
        activate(d, singer, {green+1});
        expect(d.phase == Phase::Main && d.sides[0].grave == Selection{green,escape},
               "same printing retargeted or unrelated organ triggered");
        reject(d, {singer});
        activate(d, singer+1, {escape});
        expect(d.sides[0].exile == Selection{green+1,escape}, "second copy or story target");
        give_opponent_story(d);
        play(d, {End});
        expect(d.turn == 5 && d.phase == Phase::Main, "next own turn");
        activate(d, singer, {green});
        expect(d.sides[0].grave.empty() && d.sides[0].exile.size() == 3, "quota not reset");
    });
    test("new singer can exile its own crystal payment", [&] {
        auto d = table();
        put(d, &Side::hand, {singer,green});
        play(d, {singer});
        play(d, {green});
        activate(d, singer, {green});
        expect(d.fresh(singer) && !d.status[singer].exhausted &&
               d.sides[0].exile == Selection{green} && !d.sides[0].erosion(), "fresh singer");
    });
    for (bool accept : {false,true}) test(accept ? "echo accepted" : "echo declined", [&] {
        auto d = table();
        put(d, &Side::units, {organ,organ+1});
        put(d, &Side::hand, {escape});
        put(d, &Side::grave, {red,green});
        const auto& s = d.sides[0];
        activate(d, organ, {red});
        expect(d.phase == Phase::Echo && s.exile == Selection{red} && s.hand == Selection{escape},
               "echo offered before exile or drew early");
        reject(d, {Cancel});
        if (!accept) {
            play(d, {Pass});
            expect(s.hand == Selection{escape} && s.deck.back() == 50, "decline drew a card");
            reject(d, {organ});
            activate(d, organ+1, {green});
            expect(d.phase == Phase::Echo, "decline spent the shared draw");
        }
        play(d, {Accept});
        expect(d.phase == Phase::EchoDiscard && s.hand == Selection{escape,50} &&
               d.offer(rules).options == s.hand, "discard options must include new card");
        reject(d, {});
        reject(d, {Pass});
        reject(d, {red});
        reject(d, {escape,50});
        const Id discard = accept ? escape : 50;
        play(d, {discard});
        if (accept) activate(d, organ+1, {green});
        expect(d.phase == Phase::Main && s.exile == Selection{red,green} &&
               s.grave == Selection{discard} && s.hand.size() == 1 && s.deck.back() == 49,
               "same-name limit or discard settlement");
    });
    for (bool empty : {false,true}) test(empty ? "organ empty deck" : "organ ordinary target", [&] {
        auto d = table();
        put(d, &Side::units, {organ});
        Id target = empty ? blue : hawk;
        put(d, &Side::grave, {target});
        if (empty) leave(d.sides[0]);
        activate(d, organ, {target});
        expect(d.phase == Phase::Main && d.sides[0].exile == Selection{target}, "unexpected echo");
    });

    for (Id source : {hawk,prophet}) test(source == hawk ? "hawk activation" : "prophet activation", [&] {
        auto d = table();
        put(d, &Side::units, {source,blue});
        reject(d, {source});
        put(d, &Side::units, {source+1});
        d.status[source+1] = {d.turn,true};
        play(d, {source});
        reject(d, {blue});
        play(d, {Cancel});
        for (Id id : {source,source+1}) {
            activate(d, id, {});
            reject(d, {id});
        }
        const auto& a = d.sides[0];
        const auto& b = d.sides[1];
        expect((source == hawk ? a.grave : a.front) == Selection{50,49} &&
               (source == hawk ? b.grave : b.front) == Selection{100,99},
               "both top cards must move once per source");
        expect(!d.status[source].exhausted && d.status[source+1].exhausted, "zero-cost tap");
    });
    for (int n : {7,8}) test("prophet entry with " + std::to_string(n), [&] {
        auto d = table();
        put(d, &Side::hand, {prophet});
        back(d,n);
        play(d, {prophet});
        play(d, {});
        const auto& s = d.sides[0];
        expect(s.erosion() == (n == 8 ? 10 : 8) && s.goddess() == (n == 8), "wrong self damage");
        expect(!d.sides[1].erosion(), "prophet damaged opponent on entry");
        reject(d, {prophet});
    });
    for (int n : {1,2,4,5}) test("cavalry entry with " + std::to_string(n), [&] {
        auto d = table();
        put(d, &Side::hand, {cavalry});
        reject(d, {cavalry});
        put(d, &Side::units, {red});
        d.status[red].exhausted = true;
        back(d,n);
        play(d, {cavalry});
        play(d, {});
        const int hit = n == 2 || n == 4 ? 1 : 0;
        expect(d.sides[0].erosion() == n+3 && d.sides[1].erosion() == hit, "post-payment interval");
        play(d, {Fight});
        play(d, {cavalry});
        expect(d.fresh(cavalry) && d.sides[1].erosion() == hit+2, "rush after entry");
    });
    for (bool second : {false,true}) test(second ? "charity two blue" : "charity one blue", [&] {
        auto d = table();
        put(d, &Side::hand, {charity});
        const Id other = second ? blue : red;
        put(d, &Side::units, {other});
        d.status[other].exhausted = true;
        play(d, {charity});
        play(d, {});
        expect(d.sides[0].front == Selection{50}, "charity payment");
        expect(d.sides[0].hand == (second ? Selection{49} : Selection{}) &&
               d.sides[1].hand == (second ? Selection{100} : Selection{}), "both draw exactly one");
    });
    for (bool both : {false,true}) for (Id source : {hawk,prophet,charity}) test(
        std::string(both ? "both empty with opponent first / " : "empty enemy deck / ") + std::to_string(source), [&] {
        auto d = table(both);
        leave(d.sides[1]);
        if (source == charity) {
            put(d, &Side::units, {blue});
            put(d, &Side::hand, {charity});
            if (both) leave(d.sides[0], 1); // The last card pays for the unit.
            play(d, {charity});
            play(d, {});
        } else {
            put(d, &Side::units, {source,source+1});
            if (both) leave(d.sides[0]);
            activate(d, source, {});
        }
        expect(d.done() && d.winner == (both ? 1 : 0), "wrong player lost on deck exhaustion");
    });

    for (const auto& attackers : {Selection{charity}, Selection{prophet}, Selection{charity,prophet}}) {
        test("zero damage / " + std::to_string(attackers.front()) + "+" + std::to_string(attackers.size()), [&] {
            auto d = table();
            put(d, &Side::units, attackers);
            const auto before = d.sides[1].deck;
            play(d, {Fight});
            play(d, attackers);
            expect(d.phase == Phase::Main && d.sides[1].deck == before && !d.sides[1].erosion(),
                   "zero damage changed deck or erosion");
            for (Id id : attackers) expect(d.status[id].exhausted, "attacker was not tapped");
        });
    }
    test("pursuit effects precede escape and share their limit", [&] {
        auto d = table();
        put(d, &Side::units, {pursuit,pursuit+1,pursuit+2,yellow});
        put(d, &Side::hand, {escape});
        for (Id id : {pursuit,pursuit+1,pursuit+2}) d.status[id].entered = d.turn;
        play(d, {Fight});
        play(d, {pursuit,pursuit+1});
        expect(d.phase == Phase::Counter && d.sides[1].front == Selection{100,99},
               "two copies must deal only two damage before battle");
        play(d, {escape});
        expect(d.sides[1].erosion() == 2, "escape changed earlier damage");
        play(d, {Fight});
        play(d, {pursuit+2,yellow});
        expect(d.sides[1].erosion() == 5, "same turn second alliance dealt effect damage again");
    });
    test("pursuit solo", [&] {
        auto d = table();
        put(d, &Side::units, {pursuit});
        play(d, {Fight});
        play(d, {pursuit});
        expect(d.sides[1].front == Selection{100}, "solo triggered alliance effect");
    });

    // The script requires PHASE_CHANGED / DAMAGE_CALCULATION, missing in the Web battle path.
    test("mammoth attack and turn reset", [&] {
        auto d = blocked({mammoth}, miner+50);
        play(d, {Pass});
        expect(d.power(mammoth) == 4000 && d.sides[1].grave == Selection{miner+50}, "attack bonus");
        give_opponent_story(d);
        play(d, {End});
        expect(d.turn == 5 && d.power(mammoth) == 2000, "temporary power leaked across turns");
    });
    test("mammoth defense", [&] {
        auto d = blocked({miner}, mammoth+50);
        play(d, {Pass});
        expect(d.power(mammoth+50) == 4000 && d.sides[0].grave == Selection{miner}, "defense bonus");
    });
    test("mammoth bonus from ally", [&] {
        auto d = blocked({mammoth,miner}, blue+50);
        play(d, {Pass});
        expect(d.power(mammoth) == 4000 && d.sides[0].units == Selection{mammoth} &&
               d.sides[1].grave == Selection{blue+50}, "AC 5 ally must count");
    });
    test("mammoth bonus is cleared on destruction", [&] {
        auto d = blocked({miner,blue}, mammoth+50);
        play(d, {Pass});
        expect(d.sides[1].grave == Selection{mammoth+50} && d.power(mammoth+50) == 2000,
               "grave kept bonus");
    });
    test("mammoth needs an actual combatant at AC 4 or higher", [&] {
        auto d = blocked({mammoth}, blue+50);
        put(d, &Side::units, {miner});
        play(d, {Pass});
        expect(d.sides[0].grave == Selection{mammoth} && d.sides[1].units == Selection{blue+50},
               "nonparticipant supplied bonus");
    });
    std::cout << "PASS " << passed << " P3 resonance cases\n";
}
