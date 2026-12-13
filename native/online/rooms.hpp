#pragma once

#include <cstdint>
#include <iosfwd>
#include <memory>
#include <string>
#include <string_view>
#include <vector>

namespace overheat::online {

struct Delivery {
    std::uint64_t id;
    std::string text;
    bool close = false;
    std::string reason{};
    bool binary = false;
};

// A single owner serializes input and expiration. Socket IDs must not be reused.
// Times are monotonic milliseconds, supplied by the transport (or virtual clock).
class Rooms {
public:
    Rooms();
    // Local demonstration only. Print one-time identities to the console.
    explicit Rooms(std::ostream& demo);
    ~Rooms();
    std::vector<Delivery> receive(std::uint64_t id, std::string_view json, std::int64_t now_ms);
    std::vector<Delivery> disconnect(std::uint64_t id, std::int64_t now_ms);
    std::vector<Delivery> tick(std::int64_t now_ms);
private:
    struct State;
    std::unique_ptr<State> state_;
};

} // namespace overheat::online
