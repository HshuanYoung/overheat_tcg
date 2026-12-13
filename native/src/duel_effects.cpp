#include "duel.hpp"
#include <algorithm>
#include <stdexcept>

namespace overheat::core {
namespace {
std::string who(int player) { return player ? "对手" : "我方"; }
}

bool Duel::meets_condition(Id source) const {
    const auto& rule=ability(source);
    const auto& side=sides[owner(source)];
    if(!rule.allies) return true;
    return std::count_if(side.units.begin(),side.units.end(),[&](Id id) {
        return std::string_view(face(id).color)==face(source).color;
    })>=rule.allies;
}

bool Duel::can_activate(Id source) const {
    const auto action=ability(source).action;
    if(action==Action::None || status[source].used_turn==turn || !meets_condition(source)) return false;
    const auto& s=sides[owner(source)];
    if(action==Action::Cheer) return !s.hand.empty();
    if(action==Action::CountName) return s.count_name_turn!=turn;
    return action!=Action::Exile || !s.grave.empty();
}

bool Duel::echo_target(Id target) const {
    const auto& c=face(target);
    return (c.feijing && std::string_view(c.type)=="UNIT") ||
        std::string_view(c.name).find("银乐器")!=std::string_view::npos;
}

// Mill resolves caster first. Draw and bilateral damage follow seat order
// (human, BOT), independent of who chose to take the first turn.
// Attempt both transfers even when the first empty deck has fixed the winner.
void Duel::both_move(bool mill) {
    const int first=mill?active:0;
    for(int p:{first,1-first}) {
        auto& s=sides[p];
        if(s.deck.empty()) {
            finish(p,mill?"送墓时牌库已空":"效果抽牌时牌库已空");
            continue;
        }
        const auto id=s.deck.back();
        s.deck.pop_back();
        (mill?s.grave:s.hand).push_back(id);
        if(mill) record(who(p)+"将牌库顶的 "+face(id).name+" 送墓。");
        else record(p?"对手抽 1 张牌。":std::string("我方抽到 ")+face(id).name+"。");
    }
}

void Duel::on_entry(Id id) {
    const auto& rule=ability(id);
    const auto entry=rule.entry;
    const int erosion=sides[active].erosion();
    if(entry==OnEntry::None || erosion<rule.low || erosion>rule.high) return;
    if(entry==OnEntry::DrawBoth && !meets_condition(id)) return;
    if(entry==OnEntry::MillOther) {
        auto& side=sides[active];
        if(side.mill_turn==turn || std::none_of(side.units.begin(),side.units.end(),[&](Id unit){
            return matches(unit,rule.colors[0]) || matches(unit,rule.colors[1]);
        })) return;
        side.mill_turn=turn;
        auto& other=sides[1-active];
        if(static_cast<int>(other.deck.size())<rule.mill) {
            finish(1-active,"牌库不足以送墓");
            return;
        }
        Selection moved;
        for(int i=0;i<rule.mill;++i) {
            moved.push_back(other.deck.back());
            other.grave.push_back(other.deck.back());
            other.deck.pop_back();
        }
        record(who(active)+"的 "+face(id).name+" 将对方牌库顶的 "+names(moved)+" 送墓。");
        return;
    }
    record(who(active)+"的 "+face(id).name+" 触发登场效果。");
    if(entry==OnEntry::DrawBoth) both_move(false);
    else damage(entry==OnEntry::HitSelf?active:1-active,1,true);
}

void Duel::activate(Id target) {
    auto& s=sides[active];
    const Id source=pending;
    const auto& rule=ability(source);
    status[source].used_turn=turn;
    phase=Phase::Main;
    pending=0;
    record(who(active)+"发动 "+face(source).name+" 的能力。");
    switch(rule.action) {
    case Action::Exile: {
        auto it=std::find(s.grave.begin(),s.grave.end(),target);
        if(it==s.grave.end()) throw std::logic_error("共鸣目标不在墓地");
        s.grave.erase(it);
        s.exile.push_back(target);
        status[target].exiled_by=source;
        record(who(active)+"以共鸣放逐 "+face(target).name+"。");
        if(rule.echo && echo_target(target) && s.echo_turn!=turn && !s.deck.empty()) {
            pending=source;
            phase=Phase::Echo;
        }
        break;
    }
    case Action::MillBoth: both_move(true); break;
    case Action::HitBoth:
        damage(0,1,true);
        damage(1,1,true);
        break;
    default: throw std::logic_error("没有可发动的能力");
    }
}

void Duel::echo(bool accept) {
    auto& s=sides[active];
    if(!accept) {
        record(who(active)+"放弃抽牌。");
        phase=Phase::Main;
        pending=0;
        return;
    }
    s.echo_turn=turn;
    s.hand.push_back(s.deck.back());
    s.deck.pop_back();
    record(active?"对手抽 1 张牌。":std::string("我方抽到 ")+face(s.hand.back()).name+"。");
    phase=Phase::EchoDiscard;
}

void Duel::combat_bonuses() {
    Selection combatants=attackers;
    if(defender) combatants.push_back(defender);
    for(Id source:combatants) {
        const auto& rule=ability(source);
        if(!rule.bonus) continue;
        for(Id other:combatants) {
            if(other==source || face(other).cost<rule.other_cost) continue;
            status[source].bonus+=rule.bonus;
            record(who(owner(source))+"的 "+face(source).name+" 本回合力量增加 "+std::to_string(rule.bonus)+"。");
            break;
        }
    }
}
} // namespace overheat::core
