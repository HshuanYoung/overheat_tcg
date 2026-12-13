#include "duel.hpp"
#include "opening.hpp"
#include "plain.hpp"
#include "resonance.hpp"
#include "support.hpp"
#include <algorithm>
#include <stdexcept>
#include <utility>

namespace overheat::core {
namespace {
using std::to_string;
using std::string;
string who(int p) { return p ? "对手" : "我方"; }

template<std::size_t N>
constexpr auto index_faces(const StarterCard (&cards)[N]) {
    std::array<const StarterCard*,51> table{};
    int i=0;
    for (auto& card: cards)
        for(int n=0; n<card.count; ++n) table[++i]=&card;
    return table;
}
constexpr auto faces=index_faces(starter);
constexpr auto plain_faces=index_faces(plain);
constexpr auto resonance_faces=index_faces(resonance);
constexpr auto support_faces=index_faces(support);
static_assert(faces.back() && plain_faces.back() && resonance_faces.back() && support_faces.back(), "Each preset must have 50 cards");

void transfer(Selection& from, Selection& to, Id id) {
    auto it=std::find(from.begin(),from.end(),id);
    if (it==from.end()) throw std::logic_error("卡牌区域已发生变化");
    from.erase(it);
    to.push_back(id);
}
void draw(Side& s, Selection& to) {
    if(s.deck.empty()) throw std::logic_error("牌库已空");
    to.push_back(s.deck.back());
    s.deck.pop_back();
}
void require(bool satisfied) {
    if(!satisfied) throw std::logic_error("对局状态不一致");
}
} // namespace
string Duel::names(const Selection& ids) const {
    string result;
    for (Id id:ids) {
        if (!result.empty()) result+="、";
        result+=face(id).name;
    }
    return result;
}
const StarterCard& Duel::face(Id id) const {
    if(!id || id>100) throw std::out_of_range("无效的卡牌实例");
    const auto& table=preset_==Preset::Support?support_faces:preset_==Preset::Resonance?resonance_faces:preset_==Preset::Plain?plain_faces:faces;
    return *table[(id-1)%50+1];
}
bool has(const Selection& zone, Id id) {
    return std::find(zone.begin(),zone.end(),id)!=zone.end();
}
int Side::capacity() const { return std::clamp(9-erosion(),0,static_cast<int>(deck.size())); }
bool Offer::allows(Id id) const {
    return std::any_of(buttons.begin(),buttons.end(),[id](auto b){return id==b.id;});
}
void Offer::validate(const Selection& ids) const {
    if (ids.size()==1 && allows(ids.front())) return;
    const int n=static_cast<int>(ids.size());
    if (action.empty() || n<min || n>max) throw std::invalid_argument("当前阶段不允许该操作或数量不符");
    for(Id id:ids)
        if(!has(options,id) || std::count(ids.begin(),ids.end(),id)!=1)
            throw std::invalid_argument("请选择不同的有效卡牌");
}

Duel::Duel(std::uint32_t initial,Preset preset,UnitRules rules):seed(initial),preset_(preset),rules_(std::move(rules)) {
    sides[0].rng=seed ? seed : 0x9e3779b9u;
    sides[1].rng=sides[0].rng ^ 0x85ebca6bu;
    if(!sides[1].rng) sides[1].rng=1;
    for(int i=0;i<2;++i) {
        auto& s=sides[i];
        for (Id id=1;id<=50;++id) s.deck.push_back(id+50*i);
        shuffle_deck(s.deck,s.rng);
        for(int n=0;n<4;++n) draw(s,s.hand);
    }
    record("双方各用 50 张预组，独立洗牌。");
    verify();
}
void Duel::record(string message) {
    events.push_back(std::move(message));
    if(events.size()>80) events.erase(events.begin());
}
void Duel::finish(int loser, string why) {
    if(done()) return;
    reason=who(loser)+why;
    winner=1-loser;
    phase=Phase::Done;
    actor=0;
    pending=crystal=0;
    record(reason+"，"+who(winner)+"获胜。");
}
void Duel::opening(int player, const Selection& ids) {
    auto& s=sides[player];
    swap_hand(s.deck,s.hand,s.rng,[&](Id id){return has(ids,id);});
    record(who(player)+(ids.empty()?"保留全部起手。":"换了 "+to_string(ids.size())+" 张牌。"));
}
void Duel::start_turn() {
    auto& s=sides[active];
    actor=active;
    ++turn;
    for(const auto& side:sides) for(Id id:side.units) {
        auto& u=status[id];
        u.bonus=u.damage_up=0;
        u.extra_colors=u.blocked=false;
    }
    for (Id id:s.units) status[id].exhausted=false;
    record("第 "+to_string(turn)+" 回合 · "+who(active)+(turn==1?"先手，不抽牌、不能攻击。":"重置并进入抽牌阶段。"));
    if(turn>1) {
        if(s.deck.empty()) { finish(active,"抽牌时牌库已空"); return; }
        draw(s,s.hand);
        if(!active) record("抽到 "+string(face(s.hand.back()).name)+"。");
    }
    phase=s.front.empty()?Phase::Main:Phase::Erosion;
}
void Duel::end_turn() {
    if (sides[active].hand.size()>6) { phase=Phase::Discard; return; }
    active=1-active;
    start_turn();
}
Selection Duel::ready(int player, bool attack) const {
    Selection ids;
    for(auto id:sides[player].units)
        if(!status[id].exhausted && !(attack && fresh(id) && !ability(id).rush)) ids.push_back(id);
    return ids;
}
Selection Duel::crystals(Id card) const {
    Selection ids;
    for(auto id:sides[active].hand)
        if(id!=card && face(id).feijing && std::string_view(face(id).color)==face(card).color)
            ids.push_back(id);
    return ids;
}
int Duel::remaining() const { return std::max(0,face(pending).cost-(crystal?3:0)); }
bool Duel::colored(int player, Id card) const {
    if(face(card).color_req==-1) {
        for(auto color:{"RED","WHITE","GREEN","BLUE","YELLOW"}) {
            const auto& units=sides[player].units;
            if(std::none_of(units.begin(),units.end(),[&](Id id){
                return matches(id,color);
            })) return false;
        }
        return true;
    }
    int n=0;
    for(auto id:sides[player].units)
        if(matches(id,face(card).color)) ++n;
    return n>=face(card).color_req;
}
bool Duel::can_play(Id id) const {
    const auto& s=sides[active];
    const auto& c=face(id);
    if(std::string_view(c.type)!="UNIT" || s.units.size()>=6 || !colored(active,id)) return false;
    if(c.cost<0) return -c.cost<=static_cast<int>(s.front.size());
    return c.cost<=s.capacity()+static_cast<int>(ready(active).size())+(crystals(id).empty()?0:3);
}

Offer Duel::offer(const Rules& rules) const {
    Offer q;
    const auto& s=sides[actor];
    auto stage=[&](const char* step,const char* title,string text) {
        q.step=step; q.phase=title; q.prompt=std::move(text);
    };
    auto choose=[&](Selection options,int min,int max,string action) {
        q.options=std::move(options);
        q.min=min; q.max=max;
        q.action=std::move(action);
    };
    auto button=[&](Command cmd,const char* kind,const char* label){q.buttons.push_back({cmd,kind,label});};
    switch(phase) {
    case Phase::Order:
        stage("order","先后手","选择出场顺序。先手首回合不抽牌，也不能攻击。");
        button(First,"first","先手"); button(Second,"second","后手");
        break;
    case Phase::Swap:
        stage("mulligan","起手换牌","选择要替换的手牌，或全部保留。先补牌，再洗牌。");
        choose(s.hand,0,4,"确认起手");
        break;
    case Phase::Erosion:
        stage("erosion","侵蚀阶段","可取 1 张正面侵蚀入手，其余送墓，牌顶背面侵蚀 1 张。也可不选，全部送墓。");
        choose(s.front,0,1,"处理侵蚀");
        break;
    case Phase::Main: {
        Selection options;
        for(Id id:s.hand) if(can_play(id)) options.push_back(id);
        const auto plays=options.size();
        for(Id id:s.units) if(can_activate(id)) options.push_back(id);
        const bool abilities=options.size()!=plays;
        stage("main","主要阶段",s.units.size()>=6?"单位区已满。":
            options.empty()?"当前没有能打出的单位。":"选择手牌中的单位，确认后支付费用。");
        if(abilities) q.prompt=plays?"选择手牌打出，或选择己方场上的单位发动能力。":"选择己方场上的单位发动能力。";
        if(!options.empty()) choose(std::move(options),1,1,abilities?"确认操作":"打出单位");
        if(turn>1) button(Fight,"battle","进入战斗");
        else q.prompt+=" 先手首回合不能攻击。";
        button(End,"end","结束回合");
        break;
    }
    case Phase::Reaction: {
        string prompt=window==Window::EndTurn?"对手提议结束回合。发动能力会取消本次提议。":
            window==Window::Entry?"对手正在打出单位。":window==Window::Attack?"对手宣言攻击。":"对手发动单位能力。";
        if(!effects.empty()) prompt="对手发动「"+names({effects.back()})+"」的能力。";
        stage("reaction","能力对抗",prompt+"可选场上单位发动能力，或放行。");
        choose(responses(),1,1,"发动能力");
        button(Pass,"pass","放行结算");
        break;
    }
    case Phase::Skills:
        stage("skills","单位能力","选择要发动能力的己方单位。");
        choose(responses(),1,1,"发动能力");
        button(Cancel,"cancel","返回攻击");
        break;
    case Phase::Effect: {
        const bool exile=ability(pending).action==Action::Exile;
        stage("effect",exile?"共鸣":"发动能力",exile?"选择己方墓地中的 1 张牌放逐。":ability(pending).description);
        if(exile) choose(s.grave,1,1,"确认放逐");
        else if(ability(pending).action==Action::Cheer) choose(s.hand,1,1,"弃牌并发动");
        else choose({},0,0,"确认发动");
        button(Cancel,"cancel","取消发动");
        break;
    }
    case Phase::Echo:
        stage("echo","银乐风琴师","是否抽 1 张牌，然后舍弃 1 张手牌？同名每回合限 1 次。");
        button(Accept,"accept","抽 1 弃 1"); button(Pass,"pass","放弃抽牌");
        break;
    case Phase::EchoDiscard:
        stage("echo-discard","共鸣弃牌","选择 1 张手牌弃置。可以选择刚抽到的牌。");
        choose(s.hand,1,1,"确认弃牌");
        break;
    case Phase::Crystal: {
        const bool mandatory=remaining()>s.capacity()+static_cast<int>(ready(active).size());
        stage("payment","菲晶支付","费用 "+to_string(remaining())+"。弃 1 张同色菲晶抵 3 费。"+
            (mandatory?string("本次必须选择。"):string("不选则用单位或侵蚀。")));
        choose(crystals(pending),mandatory?1:0,1,"确认菲晶");
        button(Cancel,"cancel","取消出牌");
        break;
    }
    case Phase::Tap: {
        const int cost=face(pending).cost;
        if (cost<0) {
            stage("payment","负费用支付","选择 "+to_string(-cost)+" 张正面侵蚀送墓。");
            choose(s.front,-cost,-cost,"确认支付");
        } else {
            auto opts=ready(active);
            int min=std::max(0,remaining()-s.capacity()), max=std::min(remaining(),static_cast<int>(opts.size()));
            if(max==0) {
                stage("payment","侵蚀支付","将牌库顶 "+to_string(remaining())+" 张牌正面放入侵蚀区，支付剩余费用。");
            } else {
                const auto range=min==max?to_string(min):to_string(min)+" 至 "+to_string(max);
                stage("payment","横置支付","剩余 "+to_string(remaining())+" 费。横置 "+range+
                    " 个单位，每个抵 1 费。其余用正面侵蚀支付。");
            }
            choose(std::move(opts),min,max,"确认支付");
        }
        button(Cancel,"cancel","取消出牌");
        break;
    }
    case Phase::Attack: {
        auto opts=ready(active,true);
        stage("attack","攻击宣言",opts.empty()?"没有可攻击的单位。仅速攻单位能在登场回合攻击。":"选择 1 个单位进攻，或选择 2 个单位组成联军。");
        const int count=std::min(2,static_cast<int>(opts.size()));
        if(count) choose(std::move(opts),1,count,"宣言攻击");
        if(!responses().empty()) button(Skills,"skills","单位能力");
        button(Return,"main","返回主要阶段"); button(End,"end","结束回合");
        break;
    }
    case Phase::Defense: {
        stage("defense","防御宣言","选择 1 个竖置单位防御，或不选，直接承受伤害。");
        auto guards=ready(actor);
        guards.erase(std::remove_if(guards.begin(),guards.end(),[&](Id id){return status[id].blocked;}),guards.end());
        choose(std::move(guards),0,1,"确认防御");
        break;
    }
    case Phase::Counter: {
        Selection options;
        if(rules.canInterrupt(actor==active && !attackers.empty(),actor!=active && defender!=0))
            for(Id id:s.hand) if(std::string_view(face(id).effect)=="ESCAPE" && colored(actor,id))
                options.push_back(id);
        stage("counter",chain.empty()?"战斗自由":"故事对抗",chain.empty()?"己方单位正在参战。可打出「逃脱」中止战斗，或继续结算。":"可继续打出「逃脱」回应，或放行。按逆序结算。");
        const auto skills=responses();
        if(!chain.empty() && preset_==Preset::Support) q.phase="战斗对抗";
        if(!skills.empty()) {
            q.prompt=options.empty()?"可发动己方场上单位的能力，或继续结算。":
                "可选择场上单位发动能力，或使用「逃脱」。放行后按逆序结算。";
            options.insert(options.end(),skills.begin(),skills.end());
        } else if(!chain.empty() && preset_==Preset::Support)
            q.prompt="可使用「逃脱」中止战斗，或放行并按逆序结算。";
        if(!options.empty()) choose(std::move(options),1,1,skills.empty()?"发动逃脱":"确认发动");
        button(Pass,"pass",chain.empty()?"继续战斗":"放行结算");
        break;
    }
    case Phase::Casualty:
        stage("target","联军破坏","联军合力更高，但各自不超过防御方。选择 1 名进攻单位与防御者一同破坏。");
        choose(attackers,1,1,"确认破坏");
        break;
    case Phase::Discard: {
        int n=static_cast<int>(s.hand.size())-6;
        stage("discard","结束阶段","手牌上限 6 张。选择 "+to_string(n)+" 张手牌弃置。");
        choose(s.hand,n,n,"弃牌并结束");
        break;
    }
    case Phase::Done:
        stage("done",winner==0?"胜利":"败北",reason);
        break;
    }
    return q;
}

void Duel::play(const Selection& taps) {
    auto& s=sides[active];
    int n=remaining()-static_cast<int>(taps.size());
    const auto& c=face(pending);
    if (c.cost<0) {
        for (Id id:taps) transfer(s.front,s.grave,id);
    } else {
        require(n>=0 && n<=s.capacity());
        if(crystal) transfer(s.hand,s.grave,crystal);
        for(Id id:taps) status[id].exhausted=true;
        for(int i=0;i<n;++i) draw(s,s.front);
    }
    s.hand.erase(std::find(s.hand.begin(),s.hand.end(),pending));
    string paid;
    if (crystal) paid+=" · 菲晶 "+string(face(crystal).name);
    if (!taps.empty()) paid+=(c.cost<0?" · 送墓 ":" · 横置 ")+names(taps);
    if (n>0) paid+=" · 侵蚀 "+to_string(n);
    record(who(active)+"打出 "+c.name+paid+"。");
    incoming=pending;
    pending=crystal=0;
    if(preset_==Preset::Support) react(Window::Entry);
    else enter_unit();
}
void Duel::enter_unit() {
    const Id entered=incoming;
    incoming=0;
    sides[active].units.push_back(entered);
    status[entered]={turn,false};
    phase=Phase::Main;
    on_entry(entered);
}
void Duel::step(const Rules& rules,const Selection& ids) {
    const auto q=offer(rules);
    q.validate(ids);
    const Id id=ids.empty()?0:ids.front();
    auto& s=sides[actor];
    if(id==Cancel) {
        pending=crystal=0;
        phase=phase==Phase::Skills?Phase::Attack:phase==Phase::Effect?effect_from:Phase::Main;
        return;
    }
    if(id==End) {
        if(preset_==Preset::Support) react(Window::EndTurn);
        else end_turn();
        return;
    }
    switch(phase) {
    case Phase::Order:
        active=id==First?0:1;
        phase=Phase::Swap;
        record(who(active)+"先手。");
        break;
    case Phase::Swap:
        opening(actor,ids);
        if(actor==0) actor=1;
        else start_turn();
        break;
    case Phase::Erosion:
        if (id) transfer(s.front,s.hand,id);
        s.grave.insert(s.grave.end(),s.front.begin(),s.front.end());
        s.front.clear();
        if (id && !s.deck.empty()) draw(s,s.back);
        record(who(actor)+(id?"从侵蚀区回收 "+string(face(id).name)+"。":"将正面侵蚀全部送墓。"));
        if (s.back.size()>=10) finish(actor,"背面侵蚀达到 10 张");
        else phase=Phase::Main;
        break;
    case Phase::Main:
        if (id==Fight) { phase=Phase::Attack; break; }
        pending=id;
        if(has(s.units,id)) { effect_from=Phase::Main; phase=Phase::Effect; }
        else if(face(id).cost==0) play({});
        else phase=face(id).cost>0 && !crystals(id).empty()?Phase::Crystal:Phase::Tap;
        break;
    case Phase::Effect:
        if(preset_==Preset::Support) pay_ability(id);
        else activate(id);
        break;
    case Phase::Reaction:
    case Phase::Skills:
        if(id==Pass) resume();
        else {
            effect_from=phase==Phase::Skills?Phase::Attack:phase;
            pending=id;
            phase=Phase::Effect;
        }
        break;
    case Phase::Echo: echo(id==Accept); break;
    case Phase::EchoDiscard:
        transfer(s.hand,s.grave,id);
        record(who(actor)+"以「银乐风琴师」弃置 "+names(ids)+"。");
        pending=0;
        phase=Phase::Main;
        break;
    case Phase::Crystal:
        crystal=id;
        if(remaining()) phase=Phase::Tap;
        else play({});
        break;
    case Phase::Tap: play(ids); break;
    case Phase::Attack:
        if(id==Return) phase=Phase::Main;
        else if(id==Skills) phase=Phase::Skills;
        else engage(ids);
        break;
    case Phase::Defense:
        defender=id;
        if (id) status[id].exhausted=true;
        record(who(actor)+(id?"用 "+string(face(id).name)+" 防御。":"不防御。"));
        actor=active;
        phase=Phase::Counter;
        break;
    case Phase::Counter:
        if(has(s.units,id)) {
            pending=id;
            effect_from=Phase::Counter;
            phase=Phase::Effect;
        } else counter(id);
        break;
    case Phase::Casualty:
        destroy(id); destroy(defender); clear_combat();
        break;
    case Phase::Discard:
        for (Id card:ids) transfer(s.hand,s.grave,card);
        record(who(actor)+"弃置 "+names(ids)+"。");
        end_turn();
        break;
    case Phase::Done: throw std::logic_error("对局已结束");
    }
}

void Duel::apply(const Rules& rules,const Selection& ids) {
    if(done()) throw std::invalid_argument("对局已结束");
    if(phase==Phase::Main) menu_start=history.size();
    if(phase==Phase::Main || phase==Phase::Attack || phase==Phase::Reaction || phase==Phase::Counter)
        cancel_start=history.size();
    if(ids.size()==1 && ids.front()==Surrender) {
        while(!chain.empty()) {
            const auto id=chain.back(); chain.pop_back();
            if(std::string_view(face(id).type)=="STORY") sides[owner(id)].grave.push_back(id);
        }
        if(incoming) { sides[active].grave.push_back(incoming); incoming=0; }
        effects.clear();
        clear_combat();
        finish(0,"认输");
    } else {
        step(rules,ids);
        // Never spin waiting for a response that this deck cannot provide.
        for(int n=0;!done();++n) {
            if(n>=256) throw std::logic_error("自动操作未收敛");
            const auto q=offer(rules);
            if(phase==Phase::Counter && q.options.empty()) { counter(Pass); continue; }
            if(phase==Phase::Reaction && q.options.empty()) { resume(); continue; }
            if(phase==Phase::Defense && q.options.empty()) { step(rules,{}); continue; }
            if(actor==0) break;
            step(rules,suggest(q));
        }
    }
    // Enter/return and unpaid play/cancel change no state. Drop those pairs
    // from the replay, while still invalidating old UI clicks via revision.
    if(ids.size()==1 && ids[0]==Cancel) history.resize(cancel_start);
    else if(ids.size()==1 && ids[0]==Return && history.size()==menu_start+1) history.resize(menu_start);
    else history.push_back(ids);
    ++revision;
    verify();
}

void Duel::verify() const {
    std::array<bool,101> seen{};
    auto note=[&](Id id,int player) {
        require(id>=1 && id<=100 && !seen[id] && owner(id)==player);
        seen[id]=true;
    };
    for(int i=0;i<2;++i) {
        const auto& s=sides[i];
        require(s.units.size()<=6 && s.erosion()<=10 && s.rng!=0);
        for (auto z:{&s.deck,&s.hand,&s.units,&s.front,&s.back,&s.grave,&s.exile})
            for(Id id:*z) note(id,i);
        for(Id id:s.exile) require(status[id].exiled_by && owner(status[id].exiled_by)==i);
        for(Id id:s.units) require(std::string_view(face(id).type)=="UNIT");
    }
    for(Id id:chain) {
        if(std::string_view(face(id).type)=="UNIT") require(has(sides[owner(id)].units,id));
        else note(id,owner(id));
    }
    if(incoming) note(incoming,active);
    for(Id id:effects) require(has(sides[owner(id)].units,id));
    require(std::count(seen.begin(),seen.end(),true)==100);
    require(actor==0 && (active==0 || active==1) && done()==(winner>=0));
    require(revision>history.size());
    if(phase==Phase::Effect || phase==Phase::Echo || phase==Phase::EchoDiscard)
        require(has(sides[actor].units,pending));
    else if(pending) require(has(sides[active].hand,pending));
    if(crystal) require(has(crystals(pending),crystal));
    for (auto id:attackers) require(has(sides[active].units,id) && status[id].exhausted);
    if(defender) require(has(sides[1-active].units,defender) && status[defender].exhausted);
}
} // namespace overheat::core
