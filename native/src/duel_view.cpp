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
string describe(const StarterCard& c) {
    if(c.color_req==-1) return "登场需要己方场上有红、白、绿、蓝、黄单位各 1 个。";
    if(std::string_view(c.effect)=="ESCAPE") return "需要 1 个黄色单位。己方单位参战时，中止当前战斗，参战单位保持横置。";
    if(c.feijing) return "菲晶 · 从手牌弃置，可抵扣另一张同色卡最多 3 点费用。";
    return "普通单位 · 登场当回合不能攻击，可以横置支付。";
}
}

std::string Duel::view(const Rules& rules, std::string_view error) const {
    const auto q=offer(rules);
    auto card=[&](Id id,const char* zone) {
        const auto& c=face(id);
        return "{\"id\":"+to_string(id)+",\"ref\":"+quote_json(c.ref)+",\"name\":"+quote_json(c.name)+
            ",\"color\":"+quote_json(c.color)+",\"type\":"+quote_json(c.type)+",\"zone\":"+quote_json(zone)+
            ",\"owner\":"+to_string(owner(id))+",\"cost\":"+to_string(c.cost)+",\"power\":"+to_string(c.power)+
            ",\"damage\":"+to_string(c.damage)+",\"feijing\":"+boolean(c.feijing)+
            ",\"desc\":"+quote_json(describe(c))+",\"exhausted\":"+boolean(status[id].exhausted)+
            ",\"fresh\":"+boolean(fresh(id))+"}";
    };
    auto list=[&](const Selection& ids,const char* zone) {
        string out="[";
        for(auto id:ids) {
            if(out.size()>1) out+=',';
            const auto& s=sides[owner(id)];
            out+=card(id,zone?zone:has(s.hand,id)?"hand":has(s.units,id)?"unit":"erosion");
        }
        return out+"]";
    };
    auto player=[&](int i) {
        const auto& s=sides[i];
        return "{\"hand_count\":"+to_string(s.hand.size())+",\"deck_count\":"+to_string(s.deck.size())+
            ",\"back_count\":"+to_string(s.back.size())+",\"grave_count\":"+to_string(s.grave.size())+
            ",\"goddess\":"+boolean(s.goddess())+",\"hand\":"+(i||phase==Phase::Order?string("[]"):list(s.hand,"hand"))+
            ",\"units\":"+list(s.units,"unit")+",\"front\":"+list(s.front,"erosion")+",\"grave\":"+list(s.grave,"grave")+"}";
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
    return "{\"scenario\":"+quote_json(preset()==Preset::Plain?"offline-plain":"offline")+",\"revision\":"+to_string(revision)+",\"turn\":"+to_string(turn)+
        ",\"active\":"+to_string(active)+",\"step\":"+quote_json(q.step)+",\"phase\":"+quote_json(q.phase)+
        ",\"prompt\":"+quote_json(q.prompt)+",\"action\":"+quote_json(q.action)+",\"min\":"+to_string(q.min)+
        ",\"max\":"+to_string(q.max)+",\"options\":"+list(q.options,nullptr)+",\"buttons\":"+buttons+"],\"events\":"+log+
        "],\"players\":["+player(0)+","+player(1)+"],\"attackers\":"+numbers(attackers)+
        ",\"defender\":"+to_string(defender)+",\"pending\":"+(pending?card(pending,"hand"):chain.empty()?string("null"):card(chain.back(),"stack"))+
        ",\"chain\":"+list(chain,"stack")+",\"done\":"+boolean(done())+",\"winner\":"+to_string(winner)+
        ",\"reason\":"+quote_json(reason)+",\"error\":"+quote_json(error)+",\"suggested\":"+numbers(suggest(q))+"}";
}
} // namespace overheat::core
