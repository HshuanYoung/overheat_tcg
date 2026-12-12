#include <overheat/session.hpp>
#include "battle.hpp"
#include <algorithm>
#include <iostream>
#include <stdexcept>

using namespace overheat;
using namespace overheat::core;

namespace {
int checks=0;
void expect(bool ok, const char* message) {
    if (!ok) throw std::runtime_error(message);
    ++checks;
}

Selection ids(const Zone& cards) {
    Selection values;
    for (auto& c:cards) values.push_back(c.id);
    return values;
}
void print_zone(const Zone& cards) {
    for (auto id:ids(cards)) std::cout << ' ' << id;
}

void opening(const Rules& rules,bool dump) {
    for (auto seed: {1u,7u,1234u,0xdeadbeefu}) {
        const Battle initial("mulligan",seed);
        for(unsigned mask=0;mask<16;++mask) {
            auto b=initial;
            Selection keep,swaps;
            for (unsigned i=0;i<4;++i)
                ((mask & (1u<<i)) ? swaps : keep).push_back(b.hand[i].id);
            for (size_t i=0;i<swaps.size();++i) keep.push_back(b.deck[i].id);
            std::reverse(swaps.begin(),swaps.end());
            b.apply(rules,swaps);
            expect(ids(b.hand)==keep,"wrong opening sequence");
            expect(b.deck.size()==46 && b.hand.size()==4,"opening count");
            if (!mask) expect(ids(b.deck)==ids(initial.deck),"unexpected shuffle");
            auto copy=initial;
            std::reverse(swaps.begin(),swaps.end());
            copy.apply(rules,swaps);
            expect(ids(b.deck)==ids(copy.deck),"order changed deck");
            if (dump) {
                std::cout<<seed<<' '<<mask;
                print_zone(b.hand);
                print_zone(b.deck);
                std::cout<<'\n';
            }
        }
    }
}
void paths(const Rules& rules) {
    Battle a("ambush",7);
    for (auto step:std::vector<Selection>{{49},{48},{},{},{}}) a.apply(rules,step);
    expect(a.units.size()==1 && a.units.front().id==49 && a.paid==4,"ambush target");
    expect(find(a.grave,48) && !find(a.grave,49) && a.erosion.size()==4,"ambush cost");
    Battle c("ambush-counter",7);
    for (auto step:std::vector<Selection>{{49},{48},{},{},{}}) c.apply(rules,step);
    expect(find(c.units,49) && find(c.exile,48) && find(c.exile,50),"counter path");
    Battle f("ambush",7);
    for (auto step:std::vector<Selection>{{49},{48},{},{}}) f.apply(rules,step);
    auto it=std::find_if(f.grave.begin(),f.grave.end(),[](auto& card){return card.id==49;});
    f.exile.push_back(*it); f.grave.erase(it);
    f.apply(rules,{});
    expect(f.units.empty() && find(f.grave,48) && f.paid==4,"must not retarget or refund");

    for(auto source:{46u,48u}) for (auto count:{0,1,2}) {
        Battle b("celia",7);
        expect(ids(b.prompt(rules).options)==Selection{46,48},"topmost adjusted copy");
        b.apply(rules,{source});
        b.apply(rules,{36});
        expect(!find(b.erosion,36) && find(b.facedown,36) && b.paid==1,"erosion payment");
        b.apply(rules,{});
        expect(find(b.units,source) && find(b.deck,47),"choice from hand or deck");
        Selection targets{source,50}; targets.resize(count);
        b.apply(rules,targets);
        const auto& self=*find(b.units,source);
        expect(self.power==(count?4500:3500) && self.damage==(count?3:2),"self buff");
        expect(b.opposing.front().power==(count==2?3500:2500),"opposing buff");
    }
    for(auto take:{0u,48u,50u}) {
        Battle b("apprentice",7);
        b.apply(rules,{});
        expect(b.inspected==Selection{50,49,48} && ids(b.prompt(rules).options)==Selection{50,48},"item candidates");
        b.apply(rules,take?Selection{take}:Selection{});
        auto choices=b.inspected;
        std::sort(choices.begin(),choices.end());
        do {
            auto order=b;
            order.apply(rules,choices);
            auto deck=ids(order.deck);
            expect(std::equal(choices.begin(),choices.end(),deck.rbegin()),"reordered deck top");
            expect(order.hand.size()==(take?1u:0u) && order.inspected.empty(),"item transfer");
        } while (std::next_permutation(choices.begin(),choices.end()));
    }
}
void recovery(const std::string& scenario,const std::vector<Selection>& script,bool emit) {
    Session live;
    auto first=live.start(scenario);
    if(emit) std::cout<<first<<'\n';
    std::uint32_t rev=1;
    for (auto& answer : script) {
        Session restored;
        auto snapshot=live.save();
        expect(restored.restore(snapshot) && restored.view()==live.view(),"restore pending state");
        for(auto bad: {Selection{9999},Selection{1,1}}) {
            auto reply=live.apply(rev,bad);
            expect(reply!=live.view() && live.save()==snapshot,"rejected transaction changed state");
        }
        auto result=live.apply(rev,answer);
        expect(result==restored.apply(rev,answer) && result==live.view() && snapshot!=live.save(),"replay mismatch");
        auto next=live.save();
        live.apply(rev,answer);
        expect(live.save()==next,"duplicate response");
        expect(!live.restore(next+"0") && !live.restore(snapshot.substr(0,6)) && live.save()==next,"corrupt save");
        if(emit) std::cout<<result<<'\n';
        ++rev;
    }
    auto terminal=live.save();
    live.apply(rev,{});
    expect(live.save()==terminal && live.view().find("\"done\":true")!=std::string::npos,"terminal state");
    Session incompatible(std::string(Rules::embeddedSource())+"\n-- pack change",std::string(Rules::version));
    expect(!incompatible.restore(terminal),"different Lua pack accepted");
}
} // namespace

int main(int argc,char** argv) {
    try {
        const std::string flag=argc>1?argv[1]:"";
        const Rules rules;
        opening(rules,flag=="--mulligan-vectors");
        if (flag=="--mulligan-vectors") return 0;
        paths(rules);
        const bool dump=flag=="--json";
        recovery("mulligan",{{}},dump);
        recovery("ambush",{{49},{48},{},{},{}},dump);
        recovery("ambush-counter",{{49},{48},{},{},{}},dump);
        recovery("celia",{{48},{36},{},{48,50}},dump);
        recovery("apprentice",{{},{48},{49,50}},dump);
        if (!dump) std::cout<<"PASS "<<checks<<" P1 assertions\n";
        return 0;
    } catch (const std::exception& e) {
        std::cerr<<"FAIL "<<e.what()<<'\n';
        return 1;
    }
}
