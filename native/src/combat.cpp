#include "duel.hpp"
#include <algorithm>
#include <stdexcept>

namespace overheat::core {
namespace {
std::string who(int p) { return p ? "对手" : "我方"; }
}

void Duel::engage(const Selection& ids) {
    attackers=ids;
    for(Id id:ids) status[id].exhausted=true;
    auto attack=who(active)+"用 "+face(ids[0]).name;
    if(ids.size()==2) attack+=" 和 "+std::string(face(ids[1]).name)+" 组成联军";
    record(attack+"攻击。");
    if(preset_==Preset::Support) react(Window::Attack);
    else after_declaration();
}

void Duel::after_declaration() {
    if(preset_==Preset::Support) before_defense();
    if(attackers.size()==2 && sides[active].alliance_turn!=turn) {
        for(auto id:attackers) if(const auto amount=ability(id).alliance) {
            sides[active].alliance_turn=turn;
            record(who(active)+"的 "+face(id).name+" 触发联军效果。");
            damage(1-active,amount,true);
            if(done()) { clear_combat(); return; }
            break;
        }
    }
    actor=1-active;
    phase=Phase::Defense;
}

void Duel::counter(Id card) {
    if (card!=Pass) {
        auto& hand=sides[actor].hand;
        auto it=std::find(hand.begin(),hand.end(),card);
        if(it==hand.end()) throw std::logic_error("未持有这张故事");
        chain.push_back(card);
        hand.erase(it);
        record(who(actor)+"打出「逃脱」。");
        actor=1-actor;
        return;
    }
    if(!chain.empty()) {
        // Unit abilities reference a card still on the field. Stories occupy
        // a real slot in the stack. Escape does not cancel older abilities.
        bool interrupted=false;
        while(!chain.empty()) {
            Id id=chain.back();
            chain.pop_back();
            if(std::string_view(face(id).type)=="UNIT") {
                resolve_effect(id);
                continue;
            }
            sides[owner(id)].grave.push_back(id);
            record(who(owner(id))+"的「逃脱」结算。");
            if(!interrupted) record("战斗中止，参战单位保持横置。");
            interrupted=true;
        }
        if(interrupted) clear_combat();
        else { actor=active; proposed=false; }
    } else if(!proposed) {
        proposed=true;
        actor=1-active;
    } else {
        resolve();
    }
}

void Duel::damage(int player,int amount,bool effect) {
    auto& target=sides[player];
    const auto kind=effect?" 点效果伤害":" 点战斗伤害";
    // Goddess mode is sampled once per hit. Crossing ten in this hit only
    // doubles subsequent hits. Equality with the deck size is survivable.
    const bool doubled=target.goddess();
    if(doubled) amount*=2;
    if(static_cast<int>(target.deck.size())<amount) {
        finish(player,"牌库不足以承受 "+std::to_string(amount)+kind);
        return;
    }
    for(int n=0;n<amount;++n) {
        auto& dest=target.goddess()?target.grave:target.front;
        dest.push_back(target.deck.back());
        target.deck.pop_back();
    }
    record(who(player)+(doubled?"女神化，受到双倍伤害，共 ":"受到 ")+std::to_string(amount)+kind+"。");
    if(!doubled && target.goddess()) record(who(player)+"侵蚀达到 10 张，进入女神化。");
}

void Duel::destroy(Id id) {
    auto& s=sides[owner(id)];
    auto it=std::find(s.units.begin(),s.units.end(),id);
    if(it==s.units.end()) throw std::logic_error("参战单位不在场上");
    s.units.erase(it);
    s.grave.push_back(id);
    status[id]={};
    record(who(owner(id))+"的 "+face(id).name+" 被破坏。");
}
void Duel::clear_combat() {
    attackers.clear();
    defender=0;
    proposed=false;
    if(!done()) { phase=Phase::Main; actor=active; }
}
void Duel::resolve() {
    combat_bonuses();
    if(!defender) {
        int amount=0;
        for(Id id:attackers) amount+=hit(id);
        damage(1-active,amount);
    } else {
        const int d=power(defender);
        int total=0;
        for(Id id:attackers) total+=power(id);
        record("攻击力量 "+std::to_string(total)+"，防御力量 "+std::to_string(d)+"。");
        if(total<=d) {
            for(auto id:attackers) destroy(id);
            if(total==d) destroy(defender);
        } else {
            if(attackers.size()==2) {
                const Id a=attackers[0], b=attackers[1];
                const bool beats_a=power(a)>d, beats_b=power(b)>d;
                if(!beats_a && !beats_b) {
                    actor=1-active;
                    phase=Phase::Casualty;
                    return;
                }
                if(beats_a!=beats_b) destroy(beats_a?b:a);
            }
            destroy(defender);
        }
    }
    clear_combat();
}
} // namespace overheat::core
