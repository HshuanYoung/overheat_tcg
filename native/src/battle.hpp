#pragma once
#include "rules.hpp"
#include <cstdint>
#include <string>
#include <vector>

namespace overheat::core {
using Id = std::uint32_t;
using Selection = std::vector<Id>;

struct Card {
    Id id;
    std::string ref;
    std::string name;
    int power, damage;
    bool green = false;
    bool item = false;
};
using Zone = std::vector<Card>;
const Card* find(const Zone& zone, Id id);

struct Prompt {
    Intent intent;
    std::string step, text, action;
    Zone options;
};

// A deck's back is its draw top. Opening swaps alone draw from the front.
struct Battle {
    std::string scenario;
    std::uint32_t seed, rng;
    std::uint32_t revision = 1;
    int step = 0;
    Id declared = 0;
    int paid = 0;
    Zone hand, deck, grave, units, opposing, erosion, facedown, stack, exile;
    Selection inspected;
    std::vector<std::string> events;
    std::vector<Selection> history;

    Battle(const std::string& scenario, std::uint32_t seed);
    Prompt prompt(const Rules& rules) const;
    // Validate first. The caller publishes the new state only on success.
    void apply(const Rules& rules, const Selection& ids);
    void swap_opening(const Selection& ids);
    void shuffle();
    void verify() const;
};
} // namespace overheat::core
