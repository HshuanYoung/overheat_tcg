#include "duel.hpp"
#include <algorithm>
#include <stdexcept>

namespace overheat::core {
namespace {
template<class Score> Id best(const Selection& choices,Score score) {
    if(choices.empty()) return 0;
    return *std::max_element(choices.begin(),choices.end(),[&](Id a,Id b){return score(a)<score(b);});
}
}

// Both the computer player and the optional one-move hint use this policy.
// It may inspect its own hand, public zones and counts, never deck order or
// an opponent's cards in hand. All responses run through normal validation.
Selection Duel::suggest(const Offer& q) const {
    const auto value=[this](Id id) {
        const auto& c=face(id);
        return c.power+500*c.damage-140*c.cost;
    };
    const auto& s=sides[actor];
    const auto& opponent=sides[1-actor];
    int power=0, damage=0;
    for(auto id:attackers) { power+=face(id).power; damage+=face(id).damage; }
    switch(phase) {
    case Phase::Order: return {First};
    case Phase::Swap: {
        Selection selection;
        for(Id id:q.options)
            if(std::string_view(face(id).type)=="STORY" || face(id).cost>=5) selection.push_back(id);
        return selection;
    }
    case Phase::Erosion:
        if(s.back.size()>=9 || s.deck.size()<=3 || s.hand.size()>=6) return {};
        return {best(q.options,value)};
    case Phase::Main: {
        const bool attack=q.allows(Fight) && !ready(actor,true).empty();
        const Id unit=best(q.options,[&](Id id) {
            return value(id)+(face(id).cost>=3 && !crystals(id).empty()?750:0);
        });
        if (attack && (!unit || s.units.size()>=2 || s.capacity()<face(unit).cost)) return {Fight};
        if (unit && (s.units.size()<3 ||
            (s.units.size()<5 && (s.deck.size()>8 || face(unit).cost<=static_cast<int>(ready(actor).size())))))
            return {unit};
        return {attack?Fight:End};
    }
    case Phase::Crystal:
        if(!q.min && (remaining()<3 || (s.units.empty() && s.hand.size()<=2 && s.deck.size()>10))) return {};
        return {best(q.options,[&](Id id){return -value(id);})};
    case Phase::Tap:
    case Phase::Discard: {
        auto chosen=q.options;
        std::stable_sort(chosen.begin(),chosen.end(),[&](Id a,Id b){
            auto score=[&](Id id) {
                int v=value(id);
                if(phase==Phase::Tap && fresh(id)) v-=5000;
                return v;
            };
            return score(a)<score(b);
        });
        int n=q.min;
        if(phase==Phase::Tap && face(pending).cost>0) {
            if(s.deck.size()<10) n=q.max;
            else while(n<q.max && fresh(chosen[n]) && n+1<static_cast<int>(chosen.size())) ++n;
        }
        chosen.resize(n);
        return chosen;
    }
    case Phase::Attack: {
        if(q.options.empty()) return {End};
        int guard=0;
        for(Id id:opponent.units) if(!status[id].exhausted) guard=std::max(guard,face(id).power);
        const auto a=best(q.options,[&](Id id){return face(id).power+(guard?100:3000)*face(id).damage;});
        if(guard>=face(a).power && q.max>1) {
            Id b=best(q.options,[&](Id id){return id==a?-1:face(id).power;});
            if(face(a).power+face(b).power>=guard) return {a,b};
        }
        return {a};
    }
    case Phase::Defense: {
        const Id guard=best(q.options,[&](Id id){
            const int p=face(id).power;
            return p>power?20000-p:p==power?10000:p;
        });
        if(!guard) return {};
        bool escape=false;
        for(Id id:s.hand)
            if(std::string_view(face(id).effect)=="ESCAPE" && colored(actor,id)) escape=true;
        if(face(guard).power>=power || escape || static_cast<int>(s.deck.size())<=damage*2 ||
           attackers.size()==2 || s.erosion()+damage>=10) return {guard};
        return {};
    }
    case Phase::Counter:
        if(chain.empty() && defender && !q.options.empty()) {
            const int defending=face(defender).power;
            if((actor==active && power<defending) || (actor!=active && power>defending))
                return {q.options.front()};
        }
        return {Pass};
    case Phase::Casualty: return {best(q.options,value)};
    case Phase::Done: return {};
    }
    throw std::logic_error("无对应的本地决策");
}
} // namespace overheat::core
