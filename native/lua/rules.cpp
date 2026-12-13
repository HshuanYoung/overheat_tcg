#include "rules.hpp"
#include "embedded_rules.hpp"

extern "C" {
#include <lua.h>
}

#include <cstdlib>
#include <memory>
#include <stdexcept>

namespace overheat {
namespace {

constexpr std::size_t source_limit = 16 * 1024;
constexpr std::size_t heap_limit = 256 * 1024;
constexpr int instruction_limit = 40000;

void* allocate(void* data, void* ptr, std::size_t old_size, std::size_t size) {
    auto& used = *static_cast<std::size_t*>(data);
    // For a new allocation Lua passes a type tag, not a byte count.
    const auto retained = used - (ptr ? old_size : 0);
    if (!size) {
        std::free(ptr);
        used = retained;
        return nullptr;
    }
    if (size > heap_limit - retained) return nullptr;
    auto* result = std::realloc(ptr, size);
    if (result) used = retained + size;
    return result;
}

const char* read_source(lua_State*, void* data, std::size_t* size) {
    auto& source = *static_cast<std::string_view*>(data);
    *size = source.size();
    const char* bytes = source.data();
    source = {};
    return bytes;
}

void stop_loop(lua_State* state, lua_Debug*) {
    lua_pushliteral(state, "instruction limit");
    lua_error(state);
}

std::string_view text_at(lua_State* state, int index) {
    if (lua_type(state, index) != LUA_TSTRING)
        throw std::invalid_argument("Expected a Lua string");
    std::size_t size = 0;
    const char* bytes = lua_tolstring(state, index, &size);
    return {bytes, size};
}

struct Capability {
    const char* name;
    Op op;
    Effect owner;
    int min;
    int max;
};

constexpr Capability capabilities[] = {
    {"PickChimera", Op::PickChimera, Effect::Ambush, 1, 1},
    {"DiscardGreen", Op::DiscardGreen, Effect::Ambush, 1, 1},
    {"PayFour", Op::PayFour, Effect::Ambush, 0, 0},
    {"Counter", Op::Counter, Effect::Ambush, 0, 0},
    {"Revive", Op::Revive, Effect::Ambush, 0, 0},
    {"ChooseCelia", Op::ChooseCelia, Effect::Celia, 1, 1},
    {"PayOne", Op::PayOne, Effect::Celia, 1, 1},
    {"EnterCelia", Op::EnterCelia, Effect::Celia, 0, 0},
    {"BuffTargets", Op::BuffTargets, Effect::Celia, 0, 2},
    {"RevealTop", Op::RevealTop, Effect::Apprentice, 0, 0},
    {"PickItem", Op::PickItem, Effect::Apprentice, 0, 1},
    {"OrderTop", Op::OrderTop, Effect::Apprentice, 2, 3}
};

Intent decode(lua_State* vm, Effect effect, int remaining) {
    if (lua_gettop(vm) != 8 || !lua_isinteger(vm, 7) || !lua_isinteger(vm, 8))
        throw std::invalid_argument("Expected exactly one intent and two integer bounds");
    const auto name = text_at(vm, 6);
    const auto min = lua_tointeger(vm, 7);
    const auto max = lua_tointeger(vm, 8);
    if (name == "Done" && min == 0 && max == 0) return {Op::Done, 0, 0};
    for (const auto& cap : capabilities) {
        if (effect != cap.owner || name != cap.name) continue;
        if (min < cap.min || max > cap.max || min > max) break;
        if (cap.op == Op::OrderTop && (min != remaining || max != remaining)) break;
        return {cap.op, static_cast<int>(min), static_cast<int>(max)};
    }
    throw std::invalid_argument("Unsupported intent or selection bounds");
}

// The chunk returns a version and four functions. Resolve every legal input
// before publishing a pack, then discard the entire VM including its globals.
template<class Route>
void compile_route(lua_State* vm, int index, Effect effect, Route& route) {
    if (!lua_isfunction(vm, index)) throw std::invalid_argument("Missing effect");
    for (std::size_t step = 0; step < route.size(); ++step) {
        for (int remaining = 0; remaining <= 3; ++remaining) {
            lua_pushvalue(vm, index);
            lua_pushinteger(vm, static_cast<lua_Integer>(step));
            lua_pushinteger(vm, remaining);
            if (lua_pcall(vm, 2, LUA_MULTRET, 0) != LUA_OK)
                throw std::invalid_argument("Lua rule evaluation failed or exceeded its budget");
            const Intent intent = decode(vm, effect, remaining);
            const bool terminal = step + 1 == route.size() ||
                (effect == Effect::Apprentice && step == 2 && remaining <= 1);
            if ((intent.op == Op::Done) != terminal)
                throw std::invalid_argument("Unexpected end of rule sequence");
            route[step][remaining] = intent;
            lua_settop(vm, 5);
        }
    }
}

} // namespace

std::string_view ability_source() noexcept { return resonance_rules; }
std::string_view support_source() noexcept { return support_rules; }

AbilityTable compile_abilities(std::string_view source,UnitModule module) {
    if(source.empty() || source.size()>source_limit) throw std::invalid_argument("Invalid unit pack size");
    std::size_t used=0;
    std::unique_ptr<lua_State,decltype(&lua_close)> state(lua_newstate(allocate,&used),lua_close);
    auto* vm=state.get();
    if(!vm) throw std::bad_alloc();
    lua_sethook(vm,stop_loop,LUA_MASKCOUNT,instruction_limit);
    if(lua_load(vm,read_source,&source,"units","t")!=LUA_OK ||
       lua_pcall(vm,0,LUA_MULTRET,0)!=LUA_OK || lua_gettop(vm)!=2 ||
       text_at(vm,1)!=(module==UnitModule::Support?"support.1":"resonance.1") ||
       !lua_istable(vm,2) || lua_rawlen(vm,2)>96)
        throw std::invalid_argument("Invalid unit rules");
    AbilityTable table;
    for(std::size_t i=1;i<=lua_rawlen(vm,2);++i) {
        lua_rawgeti(vm,2,i);
        if(!lua_istable(vm,3) || lua_rawlen(vm,3)>12) throw std::invalid_argument("Invalid unit row");
        const int size=static_cast<int>(lua_rawlen(vm,3));
        for(int j=1;j<=size;++j) lua_rawgeti(vm,3,j);
        auto number=[&](int index,int limit) {
            const auto value=lua_tointeger(vm,index);
            if(!lua_isinteger(vm,index) || value<0 || value>limit) throw std::invalid_argument("Invalid unit parameter");
            return static_cast<int>(value);
        };
        auto flag=[&](int index) {
            if(!lua_isboolean(vm,index)) throw std::invalid_argument("Invalid unit flag");
            return lua_toboolean(vm,index)!=0;
        };
        const auto key=text_at(vm,4), action=text_at(vm,5);
        Ability rule;
        if(module==UnitModule::Support) {
            auto colors=[&](int start) {
                for(int n=0;n<2;++n) {
                    auto color=text_at(vm,start+n);
                    if(color!="WHITE" && color!="BLUE" && color!="RED" && color!="GREEN" && color!="YELLOW")
                        throw std::invalid_argument("Invalid extra color");
                    rule.colors[n]=color;
                }
                if(rule.colors[0]==rule.colors[1]) throw std::invalid_argument("Duplicate extra color");
            };
            if(action=="Cheer" && size==7) {
                rule.action=Action::Cheer;
                rule.power_up=number(6,5000);
                rule.damage_up=number(7,5);
                colors(8);
            } else if(action=="MillOnEntry" && size==6) {
                rule.entry=OnEntry::MillOther;
                rule.mill=number(6,5);
                if(!rule.mill) throw std::invalid_argument("Missing mill count");
                colors(7);
            } else if((action=="CountName" || action=="FactionAttack") && size==5) {
                if(action=="CountName") rule.action=Action::CountName;
                else rule.attack=OnAttack::FactionAttack;
                rule.filter=text_at(vm,6);
                rule.power_up=number(7,5000);
                if(rule.filter.empty() || rule.filter.size()>96) throw std::invalid_argument("Invalid name filter");
            } else if(action=="BlockDefense" && size==5) {
                rule.attack=OnAttack::BlockDefense;
                rule.low=number(6,10);
                rule.high=number(7,10);
            } else throw std::invalid_argument("Unsupported support rule");
            rule.description=text_at(vm,3+size);
        } else {
            if(size!=12) throw std::invalid_argument("Invalid resonance row");
            const auto entry=text_at(vm,7);
            if(action=="Exile") rule.action=Action::Exile;
            else if(action=="MillBoth") rule.action=Action::MillBoth;
            else if(action=="HitBoth") rule.action=Action::HitBoth;
            else if(action!="None") throw std::invalid_argument("Unknown unit action");
            if(entry=="DrawBoth") rule.entry=OnEntry::DrawBoth;
            else if(entry=="HitSelf") rule.entry=OnEntry::HitSelf;
            else if(entry=="HitOther") rule.entry=OnEntry::HitOther;
            else if(entry!="None") throw std::invalid_argument("Unknown entry action");
            rule.allies=number(6,6);
            rule.low=number(8,10);
            rule.high=number(9,10);
            rule.rush=flag(10);
            rule.echo=flag(11);
            rule.alliance=number(12,5);
            rule.other_cost=number(13,10);
            rule.bonus=number(14,10000);
            rule.description=text_at(vm,15);
        }
        if(key.empty() || key.size()>64 || key=="NONE" || key=="ESCAPE" || rule.low>rule.high ||
           (rule.echo && rule.action!=Action::Exile) || (!rule.other_cost != !rule.bonus) ||
           rule.description.empty() || rule.description.size()>768 || !table.emplace(key,rule).second)
            throw std::invalid_argument("Inconsistent unit rule");
        lua_settop(vm,2);
    }
    if(table.empty()) throw std::invalid_argument("Empty unit rules");
    return table;
}

UnitRules bind_units(std::string_view resonance,std::string_view support) {
    auto table=compile_abilities(resonance);
    auto extra=compile_abilities(support,UnitModule::Support);
    // Pack authors can change conditions and magnitudes but cannot introduce
    // new bindings or make one preset depend on the other preset's fingerprint.
    static const auto base=compile_abilities(ability_source());
    static const auto additions=compile_abilities(support_source(),UnitModule::Support);
    auto validate=[](const AbilityTable& entries,const AbilityTable& expected) {
        if(entries.size()!=expected.size()) throw std::invalid_argument("Incomplete unit table");
        for(const auto& [key,rule]:entries) {
            const auto it=expected.find(key);
            if(it==expected.end() || rule.action!=it->second.action || rule.entry!=it->second.entry ||
               rule.attack!=it->second.attack) throw std::invalid_argument("Unknown unit binding");
        }
    };
    validate(table,base);
    validate(extra,additions);
    table.merge(extra);
    if(!extra.empty()) throw std::invalid_argument("Conflicting unit modules");
    return std::make_shared<const AbilityTable>(std::move(table));
}

UnitRules embedded_units() {
    static const auto table=bind_units(ability_source(),support_source());
    return table;
}

const Ability& ability_for(std::string_view key,const AbilityTable& table) {
    static const Ability empty;
    if(key=="NONE" || key=="ESCAPE") return empty;
    const auto it=table.find(key);
    if(it==table.end()) throw std::invalid_argument("Unknown unit effect");
    return it->second;
}

std::string_view Rules::embeddedSource() noexcept { return embedded_rules; }

Rules::Rules() : Rules(embeddedSource(), version) {}

Rules::Rules(std::string_view source, std::string_view expected_version) {
    if (source.empty() || source.size() > source_limit || expected_version.empty() || expected_version.size() > 64)
        throw std::invalid_argument("Invalid Lua rule source or version length");
    std::size_t used = 0;
    std::unique_ptr<lua_State, decltype(&lua_close)> state(lua_newstate(allocate, &used), lua_close);
    lua_State* vm = state.get();
    if (!vm) throw std::bad_alloc();
    // No standard libraries or host functions are opened, and bytecode is rejected.
    lua_sethook(vm, stop_loop, LUA_MASKCOUNT, instruction_limit);
    if (lua_load(vm, read_source, &source, "overheat", "t") != LUA_OK ||
        lua_pcall(vm, 0, LUA_MULTRET, 0) != LUA_OK || lua_gettop(vm) != 5)
        throw std::invalid_argument("Invalid Lua rule pack or budget exceeded");
    if (text_at(vm, 1) != expected_version)
        throw std::invalid_argument("Lua rule version mismatch");
    version_ = expected_version;
    compile_route(vm, 2, Effect::Ambush, ambush_);
    compile_route(vm, 3, Effect::Celia, celia_);
    compile_route(vm, 4, Effect::Apprentice, apprentice_);
    if (!lua_isfunction(vm, 5)) throw std::invalid_argument("Missing combat response");
    for (int i=0; i<4; ++i) {
        lua_pushvalue(vm, 5);
        lua_pushboolean(vm, i & 2);
        lua_pushboolean(vm, i & 1);
        if (lua_pcall(vm, 2, LUA_MULTRET, 0) != LUA_OK || lua_gettop(vm)!=6)
            throw std::invalid_argument("Invalid combat response");
        const auto action = text_at(vm, 6);
        if (action!="InterruptBattle" && action!="Unavailable")
            throw std::invalid_argument("Unsupported combat response");
        interrupt_[i] = action=="InterruptBattle";
        lua_settop(vm, 5);
    }
}

Intent Rules::next(Effect effect, int step, int remaining) const {
    if (step < 0 || remaining < 0 || remaining > 3)
        throw std::out_of_range("Invalid rule step or card count");
    const auto index = static_cast<std::size_t>(step);
    switch (effect) {
    case Effect::Ambush: return ambush_.at(index)[remaining];
    case Effect::Celia: return celia_.at(index)[remaining];
    case Effect::Apprentice: return apprentice_.at(index)[remaining];
    }
    throw std::out_of_range("Unknown effect");
}

} // namespace overheat
