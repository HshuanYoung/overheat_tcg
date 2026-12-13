#include "duel.hpp"
#include <algorithm>

namespace overheat::core {
namespace {
using std::string;
using std::to_string;
const char* boolean(bool b) {return b?"true":"false";}
string numbers(const Selection& ids) {
    string out="[";
    for(auto id:ids) {
        if(out.size()>1) out+=',';
        out+=to_string(id);
    }
    return out+"]";
}
string describe(const StarterCard& c,const Ability& skill) {
    if(!skill.description.empty()) return skill.description;
    if(c.color_req==-1) return "登场需要己方场上有红、白、绿、蓝、黄单位各 1 个。";
    if(std::string_view(c.effect)=="ESCAPE") return "需要 1 个黄色单位。己方单位参战时，中止当前战斗，参战单位保持横置。";
    if(c.feijing) return "菲晶 · 从手牌弃置，可抵扣另一张同色卡最多 3 点费用。";
    return "普通单位 · 登场当回合不能攻击，可以横置支付。";
}
string fields(const StarterCard& c,const Ability& rule,int power,int damage) {
    return "\"ref\":"+quote_json(c.ref)+",\"name\":"+quote_json(c.name)+
        ",\"color\":"+quote_json(c.color)+",\"type\":"+quote_json(c.type)+
        ",\"cost\":"+to_string(c.cost)+",\"power\":"+to_string(power)+
        ",\"damage\":"+to_string(damage)+",\"feijing\":"+boolean(c.feijing)+
        ",\"rush\":"+boolean(rule.rush)+",\"desc\":"+quote_json(describe(c,rule));
}
}

std::string Duel::catalog() const {
    string out="[";
    for(Id id=1;id<=50;) {
        const auto& c=face(id);
        if(id!=1) out+=',';
        out+="{"+fields(c,ability(id),c.power,c.damage)+",\"copies\":"+to_string(c.count)+"}";
        id+=c.count;
    }
    return out+"]";
}

std::string Duel::view(const Rules& rules, std::string_view error) const {
    const auto q=offer(rules);
    auto card=[&](Id id,const char* zone) {
        const auto& c=face(id);
        const bool usable=(phase==Phase::Main || phase==Phase::Reaction || phase==Phase::Skills || phase==Phase::Counter)
            && has(sides[actor].units,id) && has(q.options,id);
        const auto& rule=ability(id);
        string colors="["+quote_json(c.color);
        if(status[id].extra_colors) for(const auto& extra:rule.colors)
            if(extra!=c.color) colors+=","+quote_json(extra);
        return "{\"id\":"+to_string(id)+","+fields(c,rule,power(id),hit(id))+",\"zone\":"+quote_json(zone)+
            ",\"colors\":"+colors+"],\"blocked\":"+boolean(status[id].blocked)+
            ",\"owner\":"+to_string(owner(id))+",\"usable\":"+boolean(usable)+
            ",\"exiled_by\":"+to_string(status[id].exiled_by)+",\"exhausted\":"+boolean(status[id].exhausted)+
            ",\"fresh\":"+boolean(fresh(id))+"}";
    };
    auto list=[&](const Selection& ids,const char* zone) {
        string out="[";
        for(auto id:ids) {
            if(out.size()>1) out+=',';
            const auto& s=sides[owner(id)];
            out+=card(id,zone?zone:has(s.hand,id)?"hand":has(s.units,id)?"unit":has(s.grave,id)?"grave":"erosion");
        }
        return out+"]";
    };
    auto player=[&](int i) {
        const auto& s=sides[i];
        return "{\"hand_count\":"+to_string(s.hand.size())+",\"deck_count\":"+to_string(s.deck.size())+
            ",\"back_count\":"+to_string(s.back.size())+",\"grave_count\":"+to_string(s.grave.size())+
            ",\"goddess\":"+boolean(s.goddess())+",\"hand\":"+(i||phase==Phase::Order?string("[]"):list(s.hand,"hand"))+
            ",\"units\":"+list(s.units,"unit")+",\"front\":"+list(s.front,"erosion")+",\"grave\":"+list(s.grave,"grave")+
            ",\"exile\":"+list(s.exile,"exile")+"}";
    };
    string buttons="[",log="[";
    for(const auto& b:q.buttons) {
        if(buttons.size()>1) buttons+=',';
        buttons+="{\"id\":"+to_string(b.id)+",\"kind\":"+quote_json(b.kind)+",\"label\":"+quote_json(b.label)+"}";
    }
    for(const auto& msg:events) {
        if(log.size()>1) log+=',';
        log+=quote_json(msg);
    }
    auto stack=chain;
    if(incoming) stack.insert(stack.begin(),incoming);
    string focus="null";
    if(pending) focus=card(pending,has(sides[actor].units,pending)?"unit":"hand");
    else if(!effects.empty()) focus=card(effects.back(),"unit");
    else if(!stack.empty()) focus=card(stack.back(),has(sides[owner(stack.back())].units,stack.back())?"unit":"stack");
    else if(phase==Phase::Reaction && !attackers.empty()) focus=card(attackers.front(),"unit");
    return "{\"scenario\":"+quote_json(scenarios[static_cast<int>(preset())])+",\"revision\":"+to_string(revision)+",\"turn\":"+to_string(turn)+
        ",\"active\":"+to_string(active)+",\"step\":"+quote_json(q.step)+",\"phase\":"+quote_json(q.phase)+
        ",\"prompt\":"+quote_json(q.prompt)+",\"action\":"+quote_json(q.action)+",\"min\":"+to_string(q.min)+
        ",\"max\":"+to_string(q.max)+",\"options\":"+list(q.options,nullptr)+",\"buttons\":"+buttons+"],\"events\":"+log+
        "],\"players\":["+player(0)+","+player(1)+"],\"attackers\":"+numbers(attackers)+
        ",\"defender\":"+to_string(defender)+",\"pending\":"+focus+
        ",\"chain\":"+list(stack,"stack")+",\"done\":"+boolean(done())+",\"winner\":"+to_string(winner)+
        ",\"reason\":"+quote_json(reason)+",\"error\":"+quote_json(error)+",\"suggested\":"+numbers(suggest(q))+"}";
}
} // namespace overheat::core
