#include <overheat/session.hpp>
#include "duel.hpp"
#include <iostream>
#include <stdexcept>

using namespace overheat;
using namespace overheat::core;
void check_support_cases();

namespace {
void check(bool ok,const char* reason) {
    if(!ok) throw std::runtime_error(reason);
}

// Deliberately hold abilities for the opponent's turn, and use the attack
// submenu. The ordinary local policy tends to spend activations in Main.
void exercise_responses() {
    const Rules rules;
    int declarations=0,reactions=0,combat=0,cancels=0,steps=0;
    for(unsigned seed=1;seed<=40;++seed) {
        Duel oracle(seed,Preset::Support);
        Session s;
        s.start("offline-support",seed);
        auto apply=[&](const Selection& ids) {
            auto view=s.apply(oracle.revision,ids);
            oracle.apply(rules,ids);
            check(view==oracle.view(rules),"public command mismatch");
            ++steps;
        };
        auto reload=[&] {
            Session fresh;
            check(fresh.restore(s.save()) && fresh.view()==s.view(),"replay around skill choice");
            s=std::move(fresh);
        };
        apply({seed%2?First:Second});
        while(!oracle.done()) {
            check(oracle.revision<1500,"script did not converge");
            auto q=oracle.offer(rules);
            auto move=oracle.suggest(q);
            const auto& p=oracle.sides[0];
            if(oracle.phase==Phase::Main) {
                if(!move.empty() && has(p.units,move[0])) {
                    if(q.allows(Fight) && seed%2 && !p.units.empty()) move={Fight};
                    else move={End};
                }
            } else if(oracle.phase==Phase::Attack && q.allows(Skills)) {
                move={Skills};
                ++declarations;
            } else if(oracle.phase==Phase::Reaction || oracle.phase==Phase::Counter) {
                for(auto id:q.options) if(has(p.units,id)) {
                    move={id};
                    if(oracle.phase==Phase::Reaction) ++reactions;
                    else ++combat;
                    break;
                }
            } else if(oracle.phase==Phase::Effect && cancels<50) {
                const auto from=oracle.effect_from;
                const Id source=oracle.pending;
                apply({Cancel});
                check(oracle.phase==from,"cancel did not restore window");
                reload();
                if(from==Phase::Attack) apply({Skills});
                apply({source});
                reload();
                ++cancels;
            }
            apply(move);
            if(oracle.done() || (oracle.phase==Phase::Effect && (steps%3==0))) reload();
        }
    }
    check(declarations && reactions && combat && cancels==50,"missing response coverage");
    std::cout<<"PASS 40 interactive replays, "<<declarations<<" skill menus, "<<reactions
             <<" responses, "<<combat<<" combat activations, "<<cancels<<" cancels\n";
}
}
int main() {
    try {
        check_support_cases();
        exercise_responses();
        return 0;
    } catch(const std::exception& error) {
        std::cerr<<"FAIL "<<error.what()<<'\n';
        return 1;
    }
}
