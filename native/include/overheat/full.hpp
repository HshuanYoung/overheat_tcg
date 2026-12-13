#pragma once

#include <memory>
#include <string>
#include <string_view>

namespace overheat {

// A sealed, per-duel Lua world. Only data crosses the client boundary.
class FullSession {
public:
    FullSession();
    ~FullSession();
    static std::string_view pack_version() noexcept;
    std::string dispatch(std::string_view request_json);
private:
    struct State;
    std::unique_ptr<State> state_;
};

} // namespace overheat
