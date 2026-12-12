#include "rules.hpp"
#include <iostream>
#include <stdexcept>
#include <string>
using namespace overheat;

static int count = 0;
void check(bool b) {
    if (!b) throw std::runtime_error("test failed at " + std::to_string(count));
    ++count;
}
template<typename F> void rejects(F f) {
    try { f(); } catch (const std::exception&) { ++count; return; }
    check(false);
}
int main() {
    const Rules pack;
    check(pack.packVersion()==Rules::version);
    int n=0;
    for(auto op : {Op::PickChimera,Op::DiscardGreen,Op::PayFour,Op::Counter,Op::Revive,Op::Done})
        check(pack.next(Effect::Ambush,n++).op==op);
    n=0;
    for(auto op : {Op::ChooseCelia,Op::PayOne,Op::EnterCelia,Op::BuffTargets,Op::Done})
        check(pack.next(Effect::Celia,n++).op==op);
    check(pack.next(Effect::Celia,1).min == 1 && pack.next(Effect::Celia,1).max == 1);
    check(pack.next(Effect::Apprentice,0).op==Op::RevealTop);
    check(pack.next(Effect::Apprentice,1).op==Op::PickItem);
    for(int i=0;i<=3;++i){
        auto order=pack.next(Effect::Apprentice,2,i);
        check(i<=1 ? order.op==Op::Done : order.op==Op::OrderTop && order.min==i && order.max==i);
        check(pack.next(Effect::Apprentice,3,i).op==Op::Done);
    }
    rejects([&]{ pack.next(Effect::Ambush,-1); });
    rejects([&]{ pack.next(Effect::Celia,5); });
    rejects([&]{ pack.next(Effect::Apprentice,2,4); });
    rejects([&]{ pack.next(static_cast<Effect>(42),0); });
    const auto source=std::string(Rules::embeddedSource());
    const auto units=std::string(ability_source());
    check(compile_abilities(units).size()==8);
    check(ability_for("SINGER").action==Action::Exile && !ability_for("SINGER").echo);
    check(ability_for("ORGAN").echo && ability_for("PURSUIT").rush);
    rejects([]{ability_for("unknown");});
    for(const auto* wrong:{"return 'resonance.1',{}", "return 'resonance.1',{{'bad'}}","while true do end",
                           "io.open('x')", "return 'resonance.1',false", "return 'resonance.2',{}"})
        rejects([&]{compile_abilities(wrong);});
    auto reject_change=[&](const std::string& from,const std::string& to) {
        auto bad=units;
        bad.replace(bad.find(from),from.size(),to);
        rejects([&]{compile_abilities(bad);});
    };
    reject_change("SINGER","ORGAN");
    reject_change("Exile","Unknown");
    reject_change("DrawBoth","DrawDeck");
    reject_change("5, 7","8, 7");
    reject_change("false","0");
    reject_change("2000,","-1,");
    rejects([&]{ Rules x(source,"other"); });
    std::string updated=source;
    updated.replace(updated.find(Rules::version),Rules::version.size(),"test");
    const Rules patch(updated,"test");
    check(patch.packVersion()=="test");
    check(pack.packVersion()==Rules::version);
    check(!pack.canInterrupt(false,false));
    check(pack.canInterrupt(true,false));
    check(pack.canInterrupt(false,true));
    check(pack.canInterrupt(true,true));
    auto broken=source;
    broken.replace(broken.find("InterruptBattle"),15,"OpenFile");
    rejects([&]{ Rules x(broken,Rules::version); });
    for(const auto* trap: {"io.open('x')","require('x')","dofile('x')","math.random()","os.clock()",
        "debug.sethook()","load('x')","while true do end","local a = 'ab' for i=1,9999 do a = a .. a end"}) {
        rejects([&]{ Rules x(std::string(trap)+"\n"+source, Rules::version); });
    }
    rejects([&]{ Rules x(std::string(16385, ' ')+source,Rules::version); });
    rejects([&]{ Rules x("\x1bLua",Rules::version); });
    for(const auto* invalid : {"'Unknown',1,1","'BuffTargets',0,1","'PickChimera',1,99999999999","'PickChimera',0,1","'PickChimera',1.5,1"}) {
        auto bad=source;
        std::string valid="\"PickChimera\", 1, 1";
        bad.replace(bad.find(valid),valid.size(),invalid);
        rejects([&]{ Rules x(bad,Rules::version); });
    }
    std::cout<<"PASS "<<count<<" Lua checks\n";
}
