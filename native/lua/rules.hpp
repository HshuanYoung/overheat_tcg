#pragma once

#include <array>
#include <string>
#include <string_view>

namespace overheat {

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
