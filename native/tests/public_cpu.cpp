// Run via script/benchmark-p4-cpu.mjs. Only fixed, synthetic matches are
// accepted. Stdout is a pipe for hashing canonical JSON outside the timer.
#include "wire.hpp"
#include <overheat/full.hpp>

#include <array>
#include <chrono>
#include <cstdint>
#include <iostream>
#include <stdexcept>
#if defined(_WIN32)
#include <windows.h>
#include <psapi.h>
#else
#include <sys/resource.h>
#include <time.h>
#endif

namespace {
using overheat::FullSession;
using namespace overheat::online;
using Clock = std::chrono::steady_clock;
using Ticks = std::uint64_t;
using Pair = std::array<Json,2>;

#if defined(_WIN32)
Ticks number(FILETIME t) { return (Ticks(t.dwHighDateTime)<<32) | t.dwLowDateTime; }
Ticks cpu_ns() {
    FILETIME created, ended, kernel, user;
    if (!GetProcessTimes(GetCurrentProcess(),&created,&ended,&kernel,&user))
        throw std::runtime_error("GetProcessTimes failed");
    return (number(kernel)+number(user))*100;
}
Ticks cycles() {
    ULONG64 result = 0;
    if (!QueryProcessCycleTime(GetCurrentProcess(),&result))
        throw std::runtime_error("QueryProcessCycleTime failed");
    return result;
}
Ticks peak_bytes() {
    PROCESS_MEMORY_COUNTERS usage{};
    if (!GetProcessMemoryInfo(GetCurrentProcess(),&usage,sizeof usage))
        throw std::runtime_error("GetProcessMemoryInfo failed");
    return usage.PeakWorkingSetSize;
}
#else
Ticks cpu_ns() {
    timespec t{};
    if (clock_gettime(CLOCK_PROCESS_CPUTIME_ID,&t)) throw std::runtime_error("clock_gettime failed");
    return Ticks(t.tv_sec)*1000000000+t.tv_nsec;
}
Ticks cycles() { return 0; }
Ticks peak_bytes() {
    rusage usage{};
    if (getrusage(RUSAGE_SELF,&usage)) throw std::runtime_error("getrusage failed");
#if defined(__APPLE__)
    return usage.ru_maxrss;
#else
    return Ticks(usage.ru_maxrss)*1024;
#endif
}
#endif

struct Meter {
    Ticks count = 0, cpu = 0, clock_cycles = 0;
    Clock::duration wall{};
    template<class Fn> void measure(Fn fn) {
        const auto before = cpu_ns(), c = cycles();
        const auto start = Clock::now();
        fn();
        wall += Clock::now()-start;
        clock_cycles += cycles()-c;
        cpu += cpu_ns()-before;
        ++count;
    }
    Json report() const {
        return {{"count",count},{"cpuMs",cpu/1e6},{"wallMs",std::chrono::duration<double,std::milli>(wall).count()},
                {"processCycles",clock_cycles}};
    }
};

struct Phase {
    Meter commit;
    std::array<Meter,2> project;
    Pair resolve(FullSession& vm, const std::string& text, bool server) {
        // Match SessionPool's two paths. The reference discards the private
        // act response after decoding it. Both decode each seat with wire.hpp.
        commit.measure([&] {
            if (server) require(vm.commit_public(text));
            else require(parse(vm.dispatch(text)).at("error")=="");
        });
        Pair views;
        for (int seat=0;seat<2;++seat) {
            project[seat].measure([&] {
                if (server) views[seat]=parse(vm.project_public(seat));
                else {
                    Json req={{"op","project"},{"seat",seat}};
                    views[seat]=parse(vm.dispatch(req.dump()));
                }
                require(views[seat].at("error")=="");
            });
        }
        return views;
    }
    Json report() const {
        return {{"commit",commit.report()},{"seat0",project[0].report()},{"seat1",project[1].report()}};
    }
};

struct Fixture {
    int seed;
    const char* order;
    const char* a;
    const char* b;
};
constexpr auto steel="GihIjIjYGTovnjmfgpP_JeoLo_uA";
constexpr auto adventurer="GihIjIjYOVY1kX2fdZtTRgFcWXj6dQw";
constexpr Fixture fixtures[]={
    {7,"first",steel,steel}, {20261213,"second",steel,steel},
    {19,"first",adventurer,steel}, {443,"second",adventurer,adventurer}
};

const Json& inspect(const Pair& views, int previous) {
    const auto& first=views[0];
    int actor=integer(first.at("rawActor"),0,1);
    require(integer(first.at("revision"))>previous);
    for (int seat=0;seat<2;++seat) {
        const auto& v=views[seat];
        for (auto k:{"revision","rawActor","rawWinner","turn","phaseKey","done","reason"})
            require(v.at(k)==first.at(k));
        require(v.at("players").at(1).at("hand")==Json::array());
        if (actor!=seat || v.at("done")==true) {
            for (auto k:{"options","buttons","suggested"}) require(v.at(k)==Json::array());
            require(!v.contains("pending") || v.at("pending").is_null());
        }
    }
    return views[actor];
}

Json play(const Fixture& f, bool server) {
    Meter init;
    Phase opening, mulligan, play;
    std::unique_ptr<FullSession> vm;
    init.measure([&]{ vm=std::make_unique<FullSession>(); });
    Json req={{"op","start"},{"auto",false},{"seed",f.seed},{"order",f.order},
              {"deck",locked_deck({{"code",f.a}})},{"opponent",locked_deck({{"code",f.b}})}};
    bool exchanged[2]={}, reached_main=false;
    int revision=0;
    Phase* phase=&opening;
    for (int i=0;i<=610;++i) {
        const auto text=req.dump();
        auto views=phase->resolve(*vm,text,server);
        const auto& v=inspect(views,revision);
        revision=integer(v.at("revision"));
        std::cout << "C" << text << '\n' << "A" << views[0].dump() << '\n' << "B" << views[1].dump() << '\n';
        if (v.at("done")==true) {
            const auto reason=str(v,"reason");
            require(reached_main && reason!="SURRENDER" && reason!="RULE_ERROR" && reason!="TIMEOUT");
            const auto winner=integer(v.at("rawWinner"),0,1);
            auto saved=parse(vm->dispatch(R"({"op":"save"})"));
            require(saved.at("error")=="" && saved.at("save").at("packVersion")==FullSession::pack_version());
            std::cout << "S" << saved.at("save").dump() << '\n';
            return {{"seed",f.seed},{"order",f.order},{"deck",f.a},{"opponent",f.b},{"turn",v.at("turn")},
                    {"winner",winner},{"reason",reason},{"init",init.report()},{"opening",opening.report()},
                    {"mulligan",mulligan.report()},{"play",play.report()}};
        }
        // Same opening as p4-match-load.mjs: exchange the first offered
        // card once per seat. Thereafter use only the acting seat's policy.
        const auto step=str(v,"step");
        if (!reached_main && step=="main") {
            require(exchanged[0] && exchanged[1] && v.at("turn")==1);
            reached_main=true;
        }
        Json ids=Json::array();
        if (reached_main) {
            phase=&play;
            ids=v.at("suggested");
            for (const auto& id:ids) require(id!=9999);
        } else if (step=="mulligan") {
            phase=&mulligan;
            auto seat=integer(v.at("rawActor"),0,1);
            require(!exchanged[seat]);
            exchanged[seat]=true;
            ids.push_back(v.at("options").at(0).at("id"));
        } else {
            require(step=="erosion");
            phase=&opening;
        }
        req=action({{"revision",revision},{"ids",ids}});
    }
    throw std::runtime_error("no natural ending");
}
} // namespace

int main(int argc,char** argv) try {
    if (argc!=3 || std::string_view(argv[1])!="--mode" ||
        (std::string_view(argv[2])!="reference" && std::string_view(argv[2])!="server"))
        throw std::invalid_argument("run through script/benchmark-p4-cpu.mjs");
    std::ios::sync_with_stdio(false);
    const bool server=std::string_view(argv[2])=="server";
    auto games=Json::array();
    for (const auto& f:fixtures) games.push_back(play(f,server));
    const Json summary={{"mode",argv[2]},{"pack",std::string(FullSession::pack_version())},
                        {"peakBytes",peak_bytes()},{"games",std::move(games)}};
    std::cout << "R" << summary.dump() << '\n';
    return 0;
} catch (const std::exception& error) {
    std::cerr << error.what() << '\n';
    return 1;
} catch (const overheat::online::Rejected&) {
    std::cerr << "invalid benchmark command, view, or game invariant\n";
    return 1;
}
