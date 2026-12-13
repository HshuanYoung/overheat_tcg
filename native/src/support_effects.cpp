#include "duel.hpp"
#include <algorithm>
#include <stdexcept>

namespace overheat::core {
namespace {
std::string who(int player) { return player ? "对手" : "我方"; }
}

bool Duel::matches(Id id,std::string_view color) const {
    if(face(id).color==color) return true;
    if(!status[id].extra_colors) return false;
    const auto& extra=ability(id).colors;
    return color==extra[0] || color==extra[1];
}

Selection Duel::responses() const {
    Selection out;
    if(preset_!=Preset::Support) return out;
    for(Id id:sides[actor].units) if(can_activate(id)) out.push_back(id);
    return out;
}

void Duel::react(Window reason) {
    window=reason;
    actor=1-actor;
    phase=Phase::Reaction;
}

// Discard and reserve usage on declaration. Targets and filters are evaluated
// during resolution. A pass resolves the pending unit abilities newest first.
void Duel::pay_ability(Id target) {
    auto& s=sides[actor];
    const Id source=pending;
    const auto& rule=ability(source);
    if(rule.action==Action::Cheer) {
        const auto it=std::find(s.hand.begin(),s.hand.end(),target);
        if(it==s.hand.end()) throw std::logic_error("应援必须舍弃自己的 1 张手牌");
        s.hand.erase(it);
        s.grave.push_back(target);
        record(who(actor)+"舍弃 "+names({target})+"，发动 "+face(source).name+"。");
    } else if(rule.action==Action::CountName) {
        s.count_name_turn=turn;
        record(who(actor)+"发动 "+face(source).name+" 的能力。");
    } else throw std::logic_error("未知的应援效果");
    status[source].used_turn=turn;
    pending=0;
    if(effect_from==Phase::Counter) {
        // Battle responses share a single resolution order with Escape.
        chain.push_back(source);
        proposed=false;
        phase=Phase::Counter;
        actor=1-actor;
        return;
    }
    effects.push_back(source);
    if(effect_from==Phase::Reaction) {
        if(window==Window::EndTurn) window=Window::Main;
        react(window);
    } else react(effect_from==Phase::Attack?Window::Declare:Window::Main);
}

void Duel::resolve_effects() {
    while(!effects.empty()) {
        const auto id=effects.back();
        effects.pop_back();
        resolve_effect(id);
    }
}

void Duel::resolve_effect(Id id) {
    const auto& rule=ability(id);
    auto& u=status[id];
    const auto& units=sides[owner(id)].units;
    if(!has(units,id)) return;
    int times=1;
    if(rule.action==Action::Cheer) {
        u.extra_colors=true;
        u.damage_up+=rule.damage_up;
    } else {
        times=static_cast<int>(std::count_if(units.begin(),units.end(),[&](Id other) {
            return std::string_view(face(other).name).find(rule.filter)!=std::string_view::npos;
        }));
    }
    u.bonus+=times*rule.power_up;
    record(who(owner(id))+"的 "+face(id).name+" 本回合力量 "+std::to_string(power(id))+
           "，伤害 "+std::to_string(hit(id))+"。");
}

void Duel::resume() {
    resolve_effects();
    actor=active;
    switch(window) {
    case Window::Entry: enter_unit(); break;
    case Window::Attack: after_declaration(); break;
    case Window::EndTurn: end_turn(); break;
    case Window::Declare: phase=Phase::Attack; break;
    case Window::Main: phase=Phase::Main; break;
    }
}

void Duel::before_defense() {
    // The Web declaration event has exactly one source, the leading attacker.
    const auto lead=attackers.front();
    const auto& rule=ability(lead);
    const auto& s=sides[active];
    if(attackers.size()==1 && rule.attack==OnAttack::BlockDefense &&
       s.erosion()>=rule.low && s.erosion()<=rule.high) {
        for(auto id:sides[1-active].units) status[id].blocked=true;
        record(who(active)+"的 "+face(lead).name+" 令对方现有单位本回合无法防御。");
    }
    // All eligible mandatory triggers add to the same value. They commute.
    int bonus=0;
    for(auto id:s.units) {
        const auto& aura=ability(id);
        if(aura.attack==OnAttack::FactionAttack && aura.filter==face(lead).faction)
            bonus+=aura.power_up;
    }
    if(bonus) {
        status[lead].bonus+=bonus;
        record(who(active)+"的 "+face(lead).name+" 获得卫兵支援，力量 +"+std::to_string(bonus)+"。");
    }
}
} // namespace overheat::core
