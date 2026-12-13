#pragma once
#include <cstdint>
#include <memory>
#include <string>
#include <string_view>
#include <vector>

namespace overheat {

struct UnitSources {
    std::string resonance, support;
    static UnitSources bundled();
    static UnitSources decode(std::string_view verified_bytes);
};

// A local offline duel or isolated exercise. Only view() goes to the UI.
// Snapshots contain private state and are intended for local recovery.
class Session final {
public:
    Session();
    ~Session();
    Session(Session&&) noexcept;
    Session& operator=(Session&&) noexcept;
    Session(const Session&) = delete;
    Session& operator=(const Session&) = delete;
    std::string start(const std::string& scenario, std::uint32_t seed = 7);
    std::string apply(std::uint32_t revision, const std::vector<std::uint32_t>& ids);
    std::string view() const;
    std::string catalog(const std::string& scenario) const;
    std::string share_code(const std::string& scenario) const;
    std::string save() const;
    bool restore(const std::string& snapshot);
    // A pack can be activated only before a session begins.
    explicit Session(const std::string& rules_source, const std::string& version);
    explicit Session(const UnitSources& units);

private:
    struct State;
    std::unique_ptr<State> state_;
};
} // namespace overheat
