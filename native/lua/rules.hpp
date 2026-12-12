#pragma once

#include <array>
#include <string>
#include <string_view>
#include <map>

namespace overheat {

enum class Action { None, Exile, MillBoth, HitBoth };
enum class OnEntry { None, DrawBoth, HitSelf, HitOther };
struct Ability {
    Action action = Action::None;
    int allies = 0;
    OnEntry entry = OnEntry::None;
    int low = 0, high = 10;
    bool rush = false, echo = false;
    int alliance = 0, other_cost = 0, bonus = 0;
    std::string description;
};
using AbilityTable = std::map<std::string, Ability, std::less<>>;
AbilityTable compile_abilities(std::string_view source);
const Ability& ability_for(std::string_view key);
std::string_view ability_source() noexcept;

enum class Effect { Ambush, Celia, Apprentice };
enum class Op {
    PickChimera, DiscardGreen, PayFour, Counter, Revive,
    ChooseCelia, PayOne, EnterCelia, BuffTargets,
    RevealTop, PickItem, OrderTop, Done
};

struct Intent {
    Op op;
    int min;
    int max;
};

// A validated, immutable step table. No Lua stack, closure or RNG is part of a save.
class Rules {
public:
    static constexpr std::string_view version = "p2.1";
    static std::string_view embeddedSource() noexcept;
    Rules();
    Rules(std::string_view source, std::string_view expected_version);
    std::string_view packVersion() const noexcept { return version_; }
    Intent next(Effect effect, int step, int remaining = 0) const;
    bool canInterrupt(bool attacking, bool defending) const {
        return interrupt_[2 * attacking + defending];
    }

private:
    // P1 exposes only the step and the number of cards left in a three-card inspection.
    using Step = std::array<Intent, 4>;
    std::array<Step, 6> ambush_{};
    std::array<Step, 5> celia_{};
    std::array<Step, 4> apprentice_{};
    std::array<bool, 4> interrupt_{};
    std::string version_;
};

} // namespace overheat
