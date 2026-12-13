#include <overheat/full.hpp>
#include "pack_version.hpp"
extern "C" {
#include <lua.h>
#include <lauxlib.h>
#include <lualib.h>
}
#include <cstdlib>
#include <stdexcept>
#include <vector>

namespace overheat {
namespace {
struct Chunk { const char* label; const char* source; };
const Chunk pack[] = {
#include "pack.inc"
};
constexpr std::size_t heap_limit=64u*1024*1024;
constexpr std::size_t request_limit=2u*1024*1024;

struct Budget {
    std::size_t used=0;
    int ticks=0;
};
void* allocate(void* ud,void* ptr,std::size_t old,std::size_t size) {
    auto& b=*static_cast<Budget*>(ud);
    const auto kept=b.used-(ptr?old:0);
    if(!size) {
        std::free(ptr);
        b.used=kept;
        return nullptr;
    }
    if(size>heap_limit-kept) return nullptr;
    auto* result=std::realloc(ptr,size);
    if(result) b.used=kept+size;
    return result;
}
void tick(lua_State* L,lua_Debug*) {
    void* data=nullptr;
    lua_getallocf(L,&data);
    if(--static_cast<Budget*>(data)->ticks<=0) luaL_error(L,"card instruction limit reached");
}

// Continuous effects visit all zones on both sides. Most of the work here
// is the JS value model's get(object, "field") and truth(value), including
// for absent fields. Keep exceptional keys, built-ins, indexed collections
// and conversions in runtime.lua. Never cache a value or a card across calls.
int read_field(lua_State* L) {
    if(lua_type(L,1)==LUA_TTABLE && lua_type(L,2)==LUA_TSTRING &&
       lua_getmetatable(L,1) && lua_rawequal(L,-1,lua_upvalueindex(1)) &&
       !lua_rawequal(L,2,lua_upvalueindex(3))) {
        lua_settop(L,2);
        // A present property with value undefined is boxed for Object.keys.
        if(lua_rawget(L,1)==LUA_TTABLE && lua_rawequal(L,-1,lua_upvalueindex(2)))
            lua_pushnil(L);
        return 1;
    }
    lua_settop(L,2);
    lua_pushvalue(L,lua_upvalueindex(4));
    lua_insert(L,1);
    lua_call(L,2,1);
    return 1;
}
int truth(lua_State* L) {
    bool result=true;
    switch(lua_type(L,1)) {
        case LUA_TNONE:
        case LUA_TNIL: result=false; break;
        case LUA_TBOOLEAN: result=lua_toboolean(L,1)!=0; break;
        case LUA_TTABLE: result=!lua_rawequal(L,1,lua_upvalueindex(1)); break;
        case LUA_TSTRING: result=lua_rawlen(L,1)!=0; break;
        case LUA_TNUMBER: {
            const auto n=lua_tonumber(L,1);
            result=n!=0 && n==n; // Both signed zero and NaN are falsy.
            break;
        }
    }
    lua_pushboolean(L,result);
    return 1;
}
void bind_values(lua_State* L) {
    // Derive both private tags using this VM's own object constructor.
    // The closure holds (OBJECT, UNDEF, special key, original getter).
    lua_getglobal(L,"object");
    lua_pushliteral(L,"field");
    lua_pushnil(L);
    lua_call(L,2,1);
    if(!lua_getmetatable(L,-1) || lua_getfield(L,-2,"field")!=LUA_TTABLE)
        luaL_error(L,"missing runtime object tags");
    lua_pushliteral(L,"hasOwnProperty");
    lua_getglobal(L,"get");
    lua_pushcclosure(L,read_field,4);
    lua_setglobal(L,"get");
    lua_pop(L,1);
    lua_getglobal(L,"NULL");
    lua_pushcclosure(L,truth,1);
    lua_setglobal(L,"truth");
}
#ifdef OVERHEAT_SERVER_CACHE
#include "public_clone.inc"

// Compile embedded, checksum-pinned source once per server process. Bytecode
// never comes from the wire or disk. Every match still has a separate Lua heap,
// per-state globals and a fresh RNG. Do not retain a cache on mobile.
int append_bytecode(lua_State*,const void* data,std::size_t size,void* out) {
    try {
        static_cast<std::string*>(out)->append(static_cast<const char*>(data),size);
        return 0;
    } catch (...) { return 1; }
}
const std::vector<std::string>& cached_rules() {
    static const auto chunks=[] {
        std::unique_ptr<lua_State,decltype(&lua_close)> compiler(luaL_newstate(),lua_close);
        auto* L=compiler.get();
        if(!L) throw std::bad_alloc();
        std::vector<std::string> cache;
        for(const auto& item:pack) {
            if(luaL_loadbufferx(L,item.source,std::char_traits<char>::length(item.source),item.label,"t")!=LUA_OK)
                throw std::runtime_error("invalid embedded rule");
            cache.emplace_back();
            if(lua_dump(L,append_bytecode,&cache.back(),1)) throw std::bad_alloc();
            lua_pop(L,1);
        }
        return cache;
    }();
    return chunks;
}
#endif
int init(lua_State* L) {
    const luaL_Reg libs[]={{"_G",luaopen_base},{"math",luaopen_math},{"string",luaopen_string},
        {"table",luaopen_table},{"utf8",luaopen_utf8}};
    for(const auto& lib:libs) {
        luaL_requiref(L,lib.name,lib.func,1);
        lua_pop(L,1);
    }
    for(auto key:{"load","loadfile","dofile","require","print","warn","collectgarbage"}) {
        lua_pushnil(L); lua_setglobal(L,key);
    }
    lua_getglobal(L,"string");
    lua_pushnil(L); lua_setfield(L,-2,"dump");
    lua_pop(L,1);
#ifdef OVERHEAT_SERVER_CACHE
    lua_gc(L,LUA_GCSTOP);
    for(const auto& code:cached_rules()) {
        if(luaL_loadbufferx(L,code.data(),code.size(),"@embedded","b")!=LUA_OK)
            return lua_error(L);
        lua_call(L,0,0);
    }
    lua_gc(L,LUA_GCRESTART);
#else
    for(const auto& item:pack) {
        if(luaL_loadbufferx(L,item.source,std::char_traits<char>::length(item.source),item.label,"t")!=LUA_OK)
            return lua_error(L);
        lua_call(L,0,0);
    }
#endif
    bind_values(L);
    // Rule closures live for the entire session. Collect the short-lived
    // candidate lists and transaction snapshots separately.
#ifdef OVERHEAT_SERVER_CACHE
    // On the two-core host 50 live heaps share one memory allowance. Start
    // minor/major collections after 10%/48% growth instead of 20%/100%.
    lua_gc(L,LUA_GCGEN,10,48);
#else
    lua_gc(L,LUA_GCGEN,0,0);
#endif
    return 0;
}
int invoke(lua_State* L,const char* name) {
    auto& request=*static_cast<const std::string_view*>(lua_touserdata(L,1));
    lua_getglobal(L,name);
    lua_pushlstring(L,request.data(),request.size());
    lua_call(L,1,1);
    return 1;
}
int call(lua_State* L) { return invoke(L,"dispatch"); }
#ifdef OVERHEAT_SERVER_CACHE
int commit(lua_State* L) { return invoke(L,"commitPublic"); }
int first_commit(lua_State* L) {
    // Only bind against the recognized value model. An unrecognized
    // runtime keeps its own clone, as do all reference/offline sessions.
    const bool supported=lua_getglobal(L,"enablePublicValues")==LUA_TFUNCTION;
    lua_pop(L,1);
    if(supported) bind_public_clone(L);
    return commit(L);
}
int project(lua_State* L) {
    const auto seat=*static_cast<const int*>(lua_touserdata(L,1));
    lua_getglobal(L,"projectPublic");
    lua_pushinteger(L,seat);
    lua_call(L,1,1);
    return 1;
}
#endif
int trace(lua_State* L) {
    if(lua_istable(L,1)) lua_getfield(L,1,"message");
    luaL_traceback(L,L,lua_tostring(L,-1),1);
    return 1;
}
} // namespace
struct FullSession::State {
    Budget budget;
#ifdef OVERHEAT_SERVER_CACHE
    bool public_initialized=false;
#endif
    lua_State* L=lua_newstate(allocate,&budget);
    ~State() {if(L) lua_close(L);}
    void run(lua_CFunction fn,const void* request=nullptr) {
        lua_settop(L,0);
        lua_pushcfunction(L,trace);
        lua_pushcfunction(L,fn);
        if(request) lua_pushlightuserdata(L,const_cast<void*>(request));
        budget.ticks=20000;
        lua_sethook(L,tick,LUA_MASKCOUNT,10000);
        auto status=lua_pcall(L,request?1:0,request?1:0,1);
        lua_sethook(L,nullptr,0,0);
        if(status!=LUA_OK) {
            const auto* error=lua_tostring(L,-1);
            throw std::runtime_error(error?error:"failed to execute rules");
        }
    }
    std::string response() {
        std::size_t n=0;
        const char* output=lua_tolstring(L,-1,&n);
        if(!output) throw std::runtime_error("invalid rule response");
        return std::string(output,n);
    }
};
FullSession::FullSession():state_(std::make_unique<State>()) {
    if(!state_->L) throw std::bad_alloc();
#ifdef OVERHEAT_SERVER_CACHE
    cached_rules(); // Handle compiler errors outside the Lua callback.
#endif
    state_->run(init);
}
FullSession::~FullSession()=default;
std::string_view FullSession::pack_version() noexcept { return overheat_pack_version; }
std::string FullSession::dispatch(std::string_view request) {
    if(request.size()>request_limit) throw std::length_error("request too large");
    state_->run(call,&request);
    return state_->response();
}
#ifdef OVERHEAT_SERVER_CACHE
bool FullSession::commit_public(std::string_view request) {
    if(request.size()>request_limit) throw std::length_error("request too large");
    state_->run(state_->public_initialized ? commit : first_commit,&request);
    state_->public_initialized=true;
    if(!lua_isboolean(state_->L,-1)) throw std::runtime_error("invalid commit response");
    return lua_toboolean(state_->L,-1)!=0;
}
std::string FullSession::project_public(int seat) {
    if(seat!=0 && seat!=1) throw std::invalid_argument("invalid public seat");
    state_->run(project,&seat);
    return state_->response();
}
#endif
} // namespace overheat
