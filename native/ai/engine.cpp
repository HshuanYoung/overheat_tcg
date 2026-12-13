#include <overheat/full.hpp>
#include <iostream>
#include <string>

namespace {
int failed() {
    std::cout << R"({"luaError":true})" << std::endl;
    return 1;
}
}

// Local training subprocess. Use the production VM without test probes.
int main() try {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    overheat::FullSession duel;
    // Activate the server value model once. The trainer starts each real
    // game through dispatch so both seats get the normal action interface.
    if (!duel.commit_public(R"({"op":"start","auto":false,"order":"first","seed":1})"))
        return failed();
    std::string line;
    while (std::getline(std::cin, line)) {
        std::cout << duel.dispatch(line) << std::endl;
        if (!std::cout) return 1;
    }
    return std::cin.eof() ? 0 : 1;
} catch (...) {
    // A Lua exception can include request data. Never log its contents.
    return failed();
}
