#pragma once
#include <algorithm>
#include <cstdint>
#include <iterator>
#include <utility>

namespace overheat::core {
// Match the web Fisher–Yates stream without an implementation-defined distribution.
template<class Deck> void shuffle_deck(Deck& deck, std::uint32_t& rng) {
    for (std::size_t i=deck.size(); i>1; --i) {
        rng ^= rng << 13;
        rng ^= rng >> 17;
        rng ^= rng << 5;
        const auto j = (static_cast<std::uint64_t>(rng) * i) >> 32;
        std::swap(deck[i-1], deck[static_cast<std::size_t>(j)]);
    }
}

// Only call after validating the selection. Preserve hand order, draw from the
// front before shuffling. All subsequent normal draws use the other end.
template<class Deck, class Selected>
void swap_hand(Deck& deck, Deck& hand, std::uint32_t& rng, Selected selected) {
    const auto old_size = hand.size();
    for (auto it = hand.begin(); it != hand.end();) {
        if (!selected(*it)) { ++it; continue; }
        deck.push_back(std::move(*it));
        it = hand.erase(it);
    }
    const auto count = old_size - hand.size();
    if (!count) return;
    auto end = deck.begin() + count;
    hand.insert(hand.end(), std::make_move_iterator(deck.begin()), std::make_move_iterator(end));
    deck.erase(deck.begin(), end);
    shuffle_deck(deck, rng);
}
} // namespace overheat::core
