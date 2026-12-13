// Server-only implementation of runtime.lua's _globalThis.__clone. The keys
// (notably the private ORDER tag) and metatables retain their identity. Only
// values are cloned, including the ORDER list and named array properties.
// This state has no user-defined metatable code or __pairs handlers.
namespace public_clone {
constexpr int null_tag = lua_upvalueindex(1);
constexpr int undefined_tag = lua_upvalueindex(2);
constexpr int order_key = lua_upvalueindex(3);

bool needs_copy(lua_State* L, int index) {
    return lua_type(L,index)==LUA_TTABLE && !lua_rawequal(L,index,null_tag) &&
           !lua_rawequal(L,index,undefined_tag);
}

// Avoid reserving a sparse table's largest possible border as dense storage.
int hint(lua_State* L, int index) {
    const auto n=lua_rawlen(L,index);
    return n>256 ? 256 : static_cast<int>(n);
}

// Entry stack ends with the source. Leave a new table directly above it,
// registering it before descending so aliases and cycles remain intact.
void create_copy(lua_State* L, int src) {
    if(!lua_checkstack(L,8)) luaL_error(L,"snapshot stack exhausted");
    lua_pushvalue(L,order_key);
    const int fields=lua_rawget(L,src)==LUA_TTABLE ? 1+hint(L,-1) : 0;
    lua_pop(L,1);
    lua_createtable(L,hint(L,src),fields);
    if(lua_getmetatable(L,src)) lua_setmetatable(L,src+1);
    lua_pushvalue(L,src);
    lua_pushvalue(L,src+1);
    lua_rawset(L,1);
}

int clone(lua_State* L) {
    lua_settop(L,1);
    if(!needs_copy(L,1)) return 1;
    // C loops do not fire Lua count hooks. Charge the same request budget
    // in 10,000-instruction blocks, rounding up, with 16 units per field
    // and another 32 per new table. The entire traversal stays on the VM
    // heap, with no C recursion or C++ destructors crossed by Lua errors.
    tick(L,nullptr);
    int remaining=10000-32;
    lua_createtable(L,0,2048); // typical duel: 1,200 to 2,000 tables
    lua_insert(L,1);
    // Stack: memo, (source, destination, iteration key) for each level.
    int src=2;
    create_copy(L,src);
    lua_pushnil(L);
    for(;;) {
        if(!lua_next(L,src)) {
            if(src==2) return 1;
            lua_pop(L,2); // finished child; resume parent's original key
            src-=3;
            continue;
        }
        // source, destination, key, value
        if((remaining-=16)<0) { tick(L,nullptr); remaining+=10000; }
        const int value=src+3;
        if(needs_copy(L,value)) {
            lua_pushvalue(L,value);
            if(lua_rawget(L,1)==LUA_TNIL) {
                lua_pop(L,1);
                if((remaining-=32)<0) { tick(L,nullptr); remaining+=10000; }
                create_copy(L,value);
                lua_pushvalue(L,src+2);
                lua_pushvalue(L,value+1);
                lua_rawset(L,src+1);
                src=value;
                lua_pushnil(L);
                continue;
            }
            lua_replace(L,value); // replace original with its known copy
        }
        lua_pushvalue(L,src+2);
        lua_insert(L,value);
        lua_rawset(L,src+1);
    }
}
} // namespace public_clone

void bind_public_clone(lua_State* L) {
    lua_getglobal(L,"_globalThis");
    lua_getglobal(L,"NULL");
    lua_getglobal(L,"object");
    lua_pushliteral(L,"field");
    lua_pushnil(L);
    lua_call(L,2,1);
    if(lua_getfield(L,-1,"field")!=LUA_TTABLE) luaL_error(L,"missing undefined tag");
    lua_remove(L,-2);
    // An empty plain object has a single entry, [ORDER] = {}.
    lua_getglobal(L,"object");
    lua_call(L,0,1);
    lua_pushnil(L);
    if(!lua_next(L,-2) || !lua_istable(L,-2)) luaL_error(L,"missing property order tag");
    lua_pop(L,1);
    lua_remove(L,-2);
    lua_pushcclosure(L,public_clone::clone,3);
    lua_setfield(L,-2,"__clone");
    lua_pop(L,1);
}
