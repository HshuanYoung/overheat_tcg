#pragma once
#include "battle.hpp"
#include "starter.hpp"
#include <array>
#include <string_view>

namespace overheat::core {

enum class Phase { Order, Swap, Erosion, Main, Crystal, Tap, Attack, Defense, Counter, Casualty, Discard, Done };
enum Command : Id { First=1001, Second, Fight, Return, End, Cancel, Pass, Surrender=9999 };

struct Side {
    Selection hand, deck, units, front, back, grave;
    std::uint32_t rng = 0;
    int erosion() const { return static_cast<int>(front.size()+back.size()); }
    bool goddess() const { return erosion()>=10; }
    int capacity() const;
};
struct UnitState { int entered = 0; bool exhausted = false; };
struct Button { Command id; const char* kind; const char* label; };
struct Offer {
    std::string step, phase, prompt, action;
    int min = 0, max = 0;
    Selection options;
    std::vector<Button> buttons;
    bool allows(Id id) const;
    void validate(const Selection& ids) const;
};

enum class Preset { Starter, Plain };
inline int owner(Id id) { return id>50 ? 1 : 0; }
bool has(const Selection& zone, Id id);
std::string quote_json(std::string_view raw);

// Only the human's choices are persisted. Every automatic move is derived from
// the pack, seed and public history, including all AI and pass decisions.
struct Duel {
    std::array<Side,2> sides;
    std::array<UnitState,101> status{};
    std::uint32_t seed, revision = 1;
    int active = 0, actor = 0, turn = 0, winner = -1;
    Phase phase = Phase::Order;
    Id pending = 0, crystal = 0, defender = 0;
    Selection attackers, chain;
    bool proposed = false;
    std::string reason;
    std::vector<std::string> events;
    std::vector<Selection> history;
    std::size_t menu_start = 0;

    explicit Duel(std::uint32_t seed, Preset preset=Preset::Starter);
    Preset preset() const {return preset_;}
    const StarterCard& face(Id id) const;
    Offer offer(const Rules& rules) const;
    Selection suggest(const Offer& q) const;
    void apply(const Rules& rules, const Selection& ids);
    void verify() const;
    std::string view(const Rules& rules, std::string_view error = {}) const;
    bool fresh(Id id) const { return turn>0 && status[id].entered==turn; }
    bool done() const { return phase==Phase::Done; }

private:
    Preset preset_;
    std::string names(const Selection& ids) const;
    void record(std::string message);
    void finish(int loser, std::string why);
    void opening(int player, const Selection& ids);
    void start_turn();
    void end_turn();
    Selection ready(int player, bool attack=false) const;
    Selection crystals(Id card) const;
    int remaining() const;
    bool colored(int player, Id card) const;
    bool can_play(Id id) const;
    void play(const Selection& taps);
    void engage(const Selection& ids);
    void counter(Id card);
    void resolve();
    void damage(int player, int amount);
    void destroy(Id id);
    void clear_combat();
    void step(const Rules& rules, const Selection& ids);
};
} // namespace overheat::core
