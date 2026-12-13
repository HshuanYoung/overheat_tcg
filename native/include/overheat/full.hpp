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
#ifdef OVERHEAT_PUBLIC_API
    // Public rooms submit sanitized start/act commands. A commit never
    // exposes the actor's unredacted response, including on rejection.
    bool commit_public(std::string_view request_json);
    std::string project_public(int seat);
#endif
private:
    struct State;
    std::unique_ptr<State> state_;
};

} // namespace overheat
