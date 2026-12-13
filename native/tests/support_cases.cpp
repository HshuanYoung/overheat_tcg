#include "duel.hpp"
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <stdexcept>

using namespace overheat;
using namespace overheat::core;

namespace {
// First instance for each printing in script/p3-support.mts. Opposing ids add 50.
constexpr Id white=1, red=5, yellow=9, spiker=13, guard=17, bull=21, maid=25,
             escape=29, knight=31, miner=35, axe=39, part=43, recruit=47;

void expect(bool ok, const char* detail) {
    if (!ok) throw std::runtime_error(detail);
}

Duel table() {
    Duel d(7, Preset::Support);
    d.phase = Phase::Main;
    d.active = 0;
    d.turn = 3;
    for (auto& s : d.sides) {
        s.deck.insert(s.deck.end(), s.hand.begin(), s.hand.end());
        s.hand.clear();
        std::sort(s.deck.begin(), s.deck.end());
    }
    return d;
}

void next_draw(Duel& d, Id id=escape+50) {
    auto& deck = d.sides[owner(id)].deck;
    auto it = std::find(deck.begin(), deck.end(), id);
    expect(it != deck.end(), "missing top card");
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

void erosion(Duel& d, int count, int front=0) {
    for (int n=0; n<count; ++n)
        put(d, n<front ? &Side::front : &Side::back, {42u-static_cast<Id>(n)});
}

void leave(Side& s, std::size_t count = 0) {
    expect(s.deck.size() >= count, "bad deck size");
    auto end = s.deck.end() - static_cast<std::ptrdiff_t>(count);
    s.grave.insert(s.grave.end(), s.deck.begin(), end);
    s.deck.erase(s.deck.begin(), end);
}

} // namespace

void check_support_cases() {
    const Rules rules;
    int passed = 0;
    auto test = [&](const std::string& name, auto body) {
        try {
            body();
            ++passed;
        } catch (const std::exception& error) {
            throw std::runtime_error("support / " + name + " / " + error.what());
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

    auto summon = [&](Duel& d, Id unit) {
        play(d, {unit});
        expect(d.phase == Phase::Tap, "expected ordinary payment");
        play(d, {});
        expect(has(d.sides[0].units, unit), "unit failed to enter");
    };
    auto attack = [&](Duel& d, const Selection& line) {
        play(d, {Fight});
        play(d, line);
    };

    test("discard one owned hand card, cancellation and quota", [&] {
        auto d = table();
        put(d, &Side::units, {white,white+1,white+50});
        reject(d, {white});
        put(d, &Side::hand, {escape,knight,escape+50});
        reject(d, {white+50});
        play(d, {white});
        const auto q = d.offer(rules);
        expect(q.options == d.sides[0].hand && q.min == 1 && q.max == 1, "wrong discard choices");
        reject(d, {});
        reject(d, {white});
        reject(d, {escape+50});
        reject(d, {escape,knight});
        play(d, {Cancel});
        expect(d.sides[0].hand == q.options && d.sides[0].grave.empty() &&
               d.phase == Phase::Main && d.history.empty(), "cancel consumed cost or action");
        activate(d, white, {escape});
        expect(!d.status[white].exhausted && d.sides[0].grave == Selection{escape}, "discard or rotation");
        reject(d, {white});
        activate(d, white+1, {knight});
        expect(d.sides[0].grave == Selection{escape,knight} && d.power(white+1) == 3000,
               "once per instance, not per name");
    });

    struct Colors { Id source; const char *base, *one, *two; };
    for (const auto c : {Colors{white,"WHITE","BLUE","GREEN"}, Colors{red,"RED","WHITE","YELLOW"},
                         Colors{yellow,"YELLOW","RED","BLUE"}}) {
        test(std::string(c.base) + " extra colors and reset", [&] {
            auto d = table();
            put(d, &Side::units, {c.source});
            put(d, &Side::hand, {escape});
            d.status[c.source] = {d.turn, true};
            expect(!d.matches(c.source,c.one) && !d.matches(c.source,c.two), "early colors");
            activate(d, c.source, {escape});
            expect(d.power(c.source) == 3000 && d.hit(c.source) == 3 &&
                   d.status[c.source].exhausted, "fresh or rotated cheer");
            for (std::string_view color : {"RED","WHITE","YELLOW","BLUE","GREEN"})
                expect(d.matches(c.source,color) == (color==c.base || color==c.one || color==c.two),
                       "effective color mismatch");
            next_draw(d);
            play(d, {End});
            expect(d.turn == 5 && d.phase == Phase::Main && d.power(c.source) == 2500 &&
                   d.hit(c.source) == 2 && d.matches(c.source,c.base) &&
                   !d.matches(c.source,c.one) && !d.matches(c.source,c.two), "buff survived end of turn");
            activate(d, c.source, {d.sides[0].hand.front()});
            expect(d.power(c.source) == 3000, "instance quota failed to reset");
        });
    }
    for (Id source : {white,yellow}) test("supply for " + std::to_string(source), [&] {
        auto d = table();
        const auto unit = source==white ? bull : maid;
        put(d, &Side::units, {source});
        put(d, &Side::hand, {unit,escape});
        d.status[source].exhausted = true;
        reject(d, {unit});
        activate(d, source, {escape});
        summon(d, unit);
        expect(d.fresh(unit) && d.sides[0].erosion()==3, "color must not replace AC");
    });
    test("red cheer supplies yellow to an attacking participant", [&] {
        auto d = table();
        put(d, &Side::units, {red});
        put(d, &Side::hand, {escape,escape+1});
        activate(d, red, {escape+1});
        attack(d, {red});
        expect(d.phase == Phase::Counter && d.offer(rules).options == Selection{escape}, "missing story");
        play(d, {escape});
        expect(d.phase == Phase::Main && d.status[red].exhausted && d.sides[1].front.empty() &&
               d.sides[0].grave == Selection{escape+1,escape}, "escape did not interrupt");
    });
    test("three damage after cheer", [&] {
        auto d = table();
        put(d, &Side::units, {white});
        put(d, &Side::hand, {escape});
        activate(d, white, {escape});
        attack(d, {white});
        expect(d.sides[1].front == Selection{100,99,98}, "damage did not include bonus");
    });
    test("boost removed from destroyed unit", [&] {
        auto d = table();
        put(d, &Side::units, {white,miner+50});
        put(d, &Side::hand, {escape});
        activate(d, white, {escape});
        attack(d, {white});
        expect(has(d.sides[0].grave,white) && !d.matches(white,"BLUE") &&
               d.power(white)==2500 && d.hit(white)==2, "boost leaked into grave");
    });
    test("minotaur count by name, no target and shared quota", [&] {
        auto d = table();
        put(d, &Side::units, {bull,bull+1,miner,axe,knight,miner+50});
        d.status[bull] = {d.turn,true};
        play(d, {bull});
        auto q = d.offer(rules);
        expect(q.options.empty() && q.min==0 && q.max==0, "minotaur has no target");
        reject(d, {miner});
        play(d, {});
        expect(d.power(bull)==4000 && d.power(bull+1)==2000 && d.hit(bull)==2,
               "should count four friendly minotaurs including self");
        reject(d, {bull+1});
    });
    test("opponent end proposal interrupted by refreshed minotaur", [&] {
        auto d = table();
        put(d, &Side::units, {bull,bull+1,white});
        put(d, &Side::hand, {escape});
        activate(d, bull, {});
        next_draw(d);
        play(d, {End});
        expect(d.turn==4 && d.phase==Phase::Reaction && d.window==Window::EndTurn &&
               d.power(bull)==2000, "opponent end window");
        activate(d,bull+1,{});
        // The bot immediately proposes end again. A second usable ability keeps that window visible.
        expect(d.turn==4 && d.phase==Phase::Reaction && d.window==Window::EndTurn &&
               d.power(bull+1)==3000 && d.offer(rules).options==Selection{white}, "end proposal not cancelled");
        play(d, {Pass});
        expect(d.turn==5 && d.power(bull+1)==2000 && d.phase==Phase::Main, "end of bot turn");
        activate(d,bull,{});
        expect(d.power(bull)==3000, "shared quota reset");
    });

    for (Id provider : {recruit,part,knight,miner}) test("spiker color " + std::to_string(provider), [&] {
        auto d = table();
        put(d, &Side::units, {provider,white+50});
        put(d, &Side::hand, {spiker,yellow});
        summon(d, spiker);
        expect(d.sides[1].grave == ((provider==recruit || provider==part) ? Selection{100,99} : Selection{}),
               "wrong side, zone, color or mill order");
    });
    test("spiker entry with temporary color and shared quota", [&] {
        auto d = table();
        put(d, &Side::units, {red});
        put(d, &Side::hand, {spiker,spiker+1,spiker+2,escape});
        summon(d,spiker);
        activate(d,red,{escape});
        expect(d.sides[1].grave.empty(), "spiker triggered retroactively");
        summon(d,spiker+1);
        expect(d.sides[1].grave == Selection{100,99}, "temporary white/yellow not counted");
        summon(d,spiker+2);
        expect(d.sides[1].grave == Selection{100,99}, "second named trigger");
    });
    for (unsigned n : {0u,1u,2u}) test("spiker at " + std::to_string(n), [&] {
        auto d = table();
        put(d, &Side::units, {white});
        put(d, &Side::hand, {spiker});
        auto& other = d.sides[1];
        leave(other,n);
        const auto before = other.deck;
        summon(d,spiker);
        if (n<2) expect(d.done() && d.winner==0 && other.deck==before, "partial mill or missing win");
        else expect(!d.done() && other.deck.empty() && other.grave.back()==99, "exactly two cards");
    });

    auto guard_test = [&](const Selection& line, int first, int second=0, bool extra=false) {
        test("guard lead " + std::to_string(line[0]) + (extra ? " stacked" : ""), [&] {
            auto d = table();
            put(d, &Side::units, line);
            if (!has(line,guard)) put(d, &Side::units, {guard});
            if (extra) put(d, &Side::units, {guard+1});
            attack(d,line);
            expect(d.power(line.front())==first && (!second || d.power(line.back())==second),
                   "guard must buff the leading kingdom unit only");
            next_draw(d);
            play(d, {End});
            for (auto id : line) expect(d.power(id)==d.face(id).power, "guard bonus persisted");
        });
    };
    guard_test({guard},2000);
    guard_test({knight},4000);
    guard_test({guard,knight},2000,3500);
    guard_test({knight,guard},4000,1500);
    guard_test({white,guard},2500,1500);
    guard_test({guard},2500,0,true);

    for (int n : {4,5,6,7,8}) test("maid erosion " + std::to_string(n), [&] {
        auto d = table();
        put(d, &Side::units, {maid,miner+50});
        erosion(d,n,n==6 ? 3 : n==7 ? 7 : 0);
        attack(d,{maid});
        const bool blocked = n>=5 && n<=7;
        expect(has(d.sides[0].units,maid)==blocked && d.sides[1].front.size()==(blocked?2u:0u),
               "maid solo threshold or defense failure");
    });
    test("alliance remains defendable", [&] {
        auto d = table();
        put(d, &Side::units, {maid,part,miner+50});
        erosion(d,5);
        attack(d,{maid,part});
        expect(d.sides[0].units.empty() && d.sides[1].front.empty(), "maid blocked as alliance");
    });
    test("maid stops existing blockers for later attacks, not newcomers", [&] {
        auto d = table();
        put(d, &Side::units, {maid,part,part+1,miner+50,axe+50});
        erosion(d,5);
        attack(d,{maid});
        attack(d,{part});
        expect(d.sides[1].front==Selection{100,99,98} && !d.status[miner+50].exhausted &&
               !d.status[axe+50].exhausted, "existing units blocked a subsequent attack");
        put(d, &Side::units, {recruit+50});
        attack(d,{part+1});
        expect(d.status[recruit+50].exhausted && has(d.sides[0].grave,part+1), "late blocker marked too");
    });

    test("abilities at attack declaration, cancel and return", [&] {
        auto d = table();
        put(d, &Side::units, {white});
        put(d, &Side::hand, {escape});
        play(d,{Fight});
        expect(d.offer(rules).allows(Skills), "missing ability menu");
        play(d,{Skills});
        expect(d.phase==Phase::Skills && d.offer(rules).options==Selection{white}, "skills options");
        play(d,{Cancel});
        play(d,{Skills});
        play(d,{white});
        play(d,{Cancel});
        expect(d.phase==Phase::Attack && d.history.size()==1 && d.sides[0].grave.empty(),
               "cancel did not restore attack selection");
        play(d,{Skills});
        activate(d,white,{escape});
        expect(d.phase==Phase::Attack && d.power(white)==3000 && !d.offer(rules).allows(Skills),
               "declared ability failed to resume attack selection");
        play(d,{Return});
        expect(d.phase==Phase::Main && d.power(white)==3000 && !d.history.empty(),
               "return undid a paid skill");
    });
    test("respond to a paid unit before entry; surrender at that window", [&] {
        auto d = table();
        put(d, &Side::units, {bull,white+50});
        next_draw(d,spiker+50);
        play(d,{End});
        const auto& ai = d.sides[1];
        expect(d.phase==Phase::Reaction && d.window==Window::Entry && d.incoming==spiker+50 &&
               ai.hand.empty() && ai.front.size()==2 && !has(ai.units,spiker+50) &&
               d.sides[0].grave.empty(), "unit entered or triggered before pass");
        auto surrendered=d;
        play(surrendered,{Surrender});
        expect(surrendered.done() && !surrendered.incoming && has(surrendered.sides[1].grave,spiker+50),
               "lost incoming card on surrender");
        play(d,{bull});
        play(d,{Cancel});
        expect(d.phase==Phase::Reaction && d.incoming==spiker+50, "cancel removed pending play");
        activate(d,bull,{});
        expect(d.phase==Phase::Defense && d.power(bull)==2500 && has(ai.units,spiker+50) &&
               d.sides[0].grave==Selection{50,49}, "entry not resumed after response");
    });
    test("respond before guard trigger, then defense", [&] {
        auto d = table();
        put(d, &Side::units, {white,guard+50});
        put(d, &Side::hand, {escape});
        next_draw(d);
        play(d,{End});
        expect(d.phase==Phase::Reaction && d.window==Window::Attack &&
               d.status[guard+50].exhausted && d.power(guard+50)==1500, "attack window timing");
        activate(d,white,{escape});
        expect(d.phase==Phase::Defense && d.power(guard+50)==2000 && d.power(white)==3000,
               "guard or ability timing");
        reject(d,{Skills});
        play(d,{white});
        expect(has(d.sides[1].grave,guard+50) && has(d.sides[0].units,white), "defense failed");
    });
    test("respond to opposing ability before it resolves", [&] {
        auto d = table();
        put(d, &Side::units, {white,bull+50});
        put(d, &Side::hand, {escape});
        next_draw(d);
        play(d,{End});
        expect(d.phase==Phase::Reaction && d.effects==Selection{bull+50} &&
               d.power(bull+50)==2000, "minotaur resolved before response");
        activate(d,white,{escape});
        expect(d.phase==Phase::Defense && d.effects.empty() && d.power(white)==3000 &&
               d.power(bull+50)==2500, "two pending abilities did not both resolve");
    });
    test("attacking unit boosts after defense before damage", [&] {
        auto d = table();
        put(d, &Side::units, {white,axe+50});
        put(d, &Side::hand, {escape});
        attack(d,{white});
        expect(d.phase==Phase::Counter && !d.proposed && d.defender==axe+50,
               "missing free battle window");
        activate(d,white,{escape});
        expect(has(d.sides[1].grave,axe+50) && has(d.sides[0].units,white) &&
               d.power(white)==3000, "late attacker boost ignored");
    });
    test("defender interrupts damage proposal and can respond to new proposal", [&] {
        auto d = table();
        put(d, &Side::units, {white,bull,guard+50});
        put(d, &Side::hand, {escape});
        next_draw(d);
        play(d,{End});
        play(d,{Pass});
        expect(d.phase==Phase::Defense, "defense not offered");
        play(d,{white});
        expect(d.phase==Phase::Counter && d.proposed && d.status[white].exhausted,
               "missing damage proposal");
        play(d,{white});
        play(d,{Cancel});
        expect(d.phase==Phase::Counter && d.proposed, "cancel lost proposal");
        activate(d,white,{escape});
        expect(d.phase==Phase::Counter && d.proposed && d.power(white)==3000 &&
               d.offer(rules).options==Selection{bull}, "attack was resolved before new pass");
        play(d,{Pass});
        expect(has(d.sides[1].grave,guard+50) && d.sides[0].front.empty(), "incorrect defense outcome");
    });
    for (bool story_first : {true,false}) test(story_first ? "escape then ability" : "ability then escape", [&] {
        // Both items have been paid. The defending bot added the second item.
        auto d = table();
        put(d, &Side::units, {white,yellow,axe+50,bull+50,yellow+50});
        d.phase = Phase::Counter;
        d.attackers = {white};
        d.defender = axe+50;
        d.status[white].exhausted = d.status[axe+50].exhausted = true;
        const Id source = story_first ? bull+50 : white;
        const Id story = story_first ? escape : escape+50;
        d.status[source].used_turn = d.turn;
        if (story_first) d.sides[1].count_name_turn = d.turn;
        else put(d, &Side::grave, {escape}); // White's discard cost.
        put(d, &Side::hand, {story});
        d.sides[owner(story)].hand.pop_back();
        d.chain = story_first ? Selection{story,source} : Selection{source,story};
        play(d,{Pass});
        auto event = [&](const char* text) {
            return std::find_if(d.events.begin(), d.events.end(), [&](const std::string& line) {
                return line.find(text) != std::string::npos;
            });
        };
        const auto buff = event("本回合力量"), interrupt = event("战斗中止");
        expect(buff!=d.events.end() && interrupt!=d.events.end() && (buff<interrupt)==story_first,
               "mixed stack did not resolve newest first");
        expect(d.phase==Phase::Main && d.chain.empty() && d.power(source)==3000 &&
               has(d.sides[owner(story)].grave,story) && has(d.sides[0].units,white) &&
               has(d.sides[1].units,axe+50) && d.status[white].exhausted &&
               d.status[axe+50].exhausted && d.sides[1].front.empty(), "mixed stack final state");
    });
    std::cout << "PASS support: " << passed << " cases\n";
}
