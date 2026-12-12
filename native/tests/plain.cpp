#include "duel.hpp"
#include <overheat/session.hpp>
#include <algorithm>
#include <iostream>
#include <stdexcept>
#include <string_view>

using namespace overheat;
using namespace overheat::core;
namespace {
void check(bool ok,const char* message) {
    if(!ok) throw std::runtime_error(message);
}
Duel setup(Id unit, unsigned colors=31) {
    Duel game(1,Preset::Plain);
    game.phase=Phase::Main;
    game.turn=3;
    auto& s=game.sides[0];
    s.deck.insert(s.deck.end(),s.hand.begin(),s.hand.end());
    s.hand.clear();
    auto place=[&](Id id, Selection& zone) {
        auto pos=std::find(s.deck.begin(),s.deck.end(),id);
        check(pos!=s.deck.end(),"missing instance");
        zone.push_back(id);
        s.deck.erase(pos);
    };
    place(unit,s.hand);
    if(game.face(unit).color_req==-1) {
        unsigned bit=0;
        for(auto color:{"WHITE","RED","BLUE","GREEN","YELLOW"}) {
            auto it=std::find_if(s.deck.begin(),s.deck.end(),[&](Id id){
                const auto& c=game.face(id);
                return std::string_view(c.color)==color && c.feijing;
            });
            check(it!=s.deck.end(),"missing color source");
            Id id=*it;
            if (colors & (1u << bit)) {
                place(id,s.units);
                game.status[id]={1,true}; // Exhausted cards can supply color, but cannot be tapped.
            } else place(id,s.front);
            ++bit;
        }
    }
    game.verify();
    return game;
}
void entry(const Rules& rules,Id id,bool crystal) {
    auto game=setup(id);
    auto& s=game.sides[0];
    const auto& c=game.face(id);
    Id paid=0;
    if(crystal) {
        auto it=std::find_if(s.deck.begin(),s.deck.end(),[&](Id other) {
            return game.face(other).feijing && std::string_view(game.face(other).color)==c.color;
        });
        check(it!=s.deck.end(),"no crystal");
        paid=*it;
        s.hand.push_back(paid);
        s.deck.erase(it);
    }
    check(has(game.offer(rules).options,id),"eligible unit rejected");
    game.apply(rules,{id});
    if(crystal) {
        check(game.phase==Phase::Crystal && !has(game.offer(rules).options,id),"invalid crystal offer");
        game.apply(rules,{paid});
        if(game.phase==Phase::Tap) check(s.grave.empty() && has(s.hand,paid),"premature payment");
    }
    if(game.phase==Phase::Tap) game.apply(rules,{});
    if(crystal) check(s.grave==Selection{paid},"crystal not discarded");
    check(game.phase==Phase::Main && s.hand.empty() && has(s.units,id) && game.fresh(id),"unit entry");
    check(s.erosion()==std::max(0,c.cost-(crystal?3:0)),"payment");
}
} // namespace

int main() {
    try {
        const Rules rules;
        Duel catalog(5,Preset::Plain);
        int units=0, restricted=0;
        for(Id id=1;id<=50;id+=catalog.face(id).count) {
            const auto& c=catalog.face(id);
            if(std::string_view(c.type)!="UNIT") continue;
            if(c.color_req==-1) {
                for(unsigned colors=0;colors<31;++colors) {
                    auto game=setup(id,colors);
                    check(!has(game.offer(rules).options,id),"missing color was allowed");
                    ++restricted;
                }
            }
            entry(rules,id,false);
            entry(rules,id,true);
            ++units;
        }
        check(units==19 && restricted==31,"catalog coverage");
        Session previous;
        // Actual interrupted payment captured on the P2 Android offline QA build.
        check(previous.restore("OH2 12280424991891879851 2772144282712829175 890881066 3 4 1 1001 2 31 21 1 10 16292645750681822510"),"P2 save compatibility");
        check(previous.view().find("\"step\":\"payment\"")!=std::string::npos,"P2 pending action");
        int actions=0;
        std::uint64_t digest=0;
        for(unsigned seed=1;seed<=64;++seed) {
            Duel d(seed,Preset::Plain);
            Session session;
            check(session.start("offline-plain",seed)==d.view(rules),"plain start");
            for(unsigned n=1;!d.done();++n) {
                check(n<=1000,"roundtrip stall");
                const auto ids=n==1 ? Selection{seed%2?First:Second}:d.suggest(d.offer(rules));
                d.apply(rules,ids);
                auto view=session.apply(n,ids);
                check(view==d.view(rules),"plain session mismatch");
                if(n%17==0 || d.done()) {
                    Session restored;
                    check(restored.restore(session.save()) && view==restored.view(),"plain save");
                }
                ++actions;
            }
            for(unsigned char byte:session.save()) digest=digest*31+byte;
        }
        std::cout<<"PASS 19 units x 2 payments, 31 incomplete color sets rejected, P2 Android save, 64 offline games, "
                 <<actions<<" choices, digest "<<digest<<"\n";
        return 0;
    } catch (const std::exception& e) {
        std::cerr<<"FAIL "<<e.what()<<"\n";
        return 1;
    }
}
