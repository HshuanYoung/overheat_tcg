#pragma once

#include "wire.hpp"
#include <chrono>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <system_error>
#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace overheat::online {
namespace fs = std::filesystem;
using Epoch = std::int64_t;
inline Epoch epoch() {
    using namespace std::chrono;
    return duration_cast<milliseconds>(system_clock::now().time_since_epoch()).count();
}

inline fs::path private_dir(const char* key) {
    const char* env = std::getenv(key);
    if (!env || !*env) return {};
    fs::path dir(env);
    if (!dir.is_absolute() || !fs::is_directory(dir) || fs::is_symlink(dir))
        throw std::runtime_error("invalid service directory");
#ifndef _WIN32
    struct stat info{};
    if (::stat(dir.c_str(), &info) || info.st_uid != geteuid() || (info.st_mode & 0077))
        throw std::runtime_error("service directory must be private");
#endif
    return dir;
}

inline Json read_record(const fs::path& path, std::size_t limit) {
    if (!fs::is_regular_file(fs::symlink_status(path)) || fs::file_size(path) > limit)
        throw std::runtime_error("invalid private record");
    std::ifstream file(path, std::ios::binary);
    return parse(string(std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>()));
}

// The HTTP process authenticates against the Web account table. Its only
// handshake with C++ is an atomic, short-lived, device-bound ticket.
inline string redeem(const fs::path& dir, const string& token, const string& device) {
    try {
        require(token.size() == 64 && hex(token));
        auto used = dir / (token + ".used");
        fs::rename(dir / (token + ".json"), used);
        struct Unlink {
            fs::path path;
            ~Unlink() { std::error_code ec; fs::remove(path,ec); }
        } unlink{used};
        const auto data = read_record(used,2048);
        auto expires = data.at("expires").get<Epoch>();
        auto time = epoch();
        require(data.at("device") == device && expires > time && expires <= time + 60000);
        return str(data,"user",200);
    } catch (...) { throw Rejected{"AUTH","登录票据无效或已过期，请重新登录"}; }
}

// The owner thread replaces the entire small committed log *before* publishing
// its new revision. A stale temporary file is never a recovery candidate.
class Checkpoints {
    fs::path root_;
    Epoch heartbeat_ = 0;
    bool failed_ = false;
    void write(const fs::path& path, const Json& value) {
        try {
            auto tmp = path;
            tmp += ".tmp";
            std::ofstream file;
            file.exceptions(std::ios::failbit | std::ios::badbit);
            file.open(tmp,std::ios::binary|std::ios::trunc);
            file << value.dump();
            file.close();
#ifdef _WIN32
            if (!MoveFileExW(tmp.c_str(),path.c_str(),MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH))
                throw std::runtime_error("replace failed");
#else
            auto sync = [](const fs::path& target) {
                int fd = ::open(target.c_str(), O_RDONLY | O_CLOEXEC);
                if (fd < 0) throw std::runtime_error("open failed");
                auto result = ::fsync(fd);
                ::close(fd);
                if (result) throw std::runtime_error("sync failed");
            };
            sync(tmp);
            fs::rename(tmp,path);
            sync(root_);
#endif
        } catch (...) {
            failed_ = true;
            std::cerr << "Checkpoint failed. Refusing further play until restart.\n";
            throw;
        }
    }
    fs::path record(const string& code) const { return root_ / (code + ".json"); }

public:
    explicit Checkpoints(bool demo) : root_(demo ? fs::path{} : private_dir("OVERHEAT_STATE_DIR")) {
        if (!root_.empty()) fs::create_directories(root_ / "finished");
    }
    bool enabled() const { return !root_.empty(); }
    bool failed() const { return failed_; }
    void save(const string& code, const Json& data) { if (enabled()) write(record(code), data); }
    void finish(const string& code, const Json& result) {
        if (!enabled()) return;
        // Even if interrupted between the two renames a completed game can
        // never reappear as active. No cards, commands, device IDs or seeds
        // survive in the result.
        save(code,result);
        archive(code,result);
    }
    void archive(const string& code, const Json& result) {
        auto name = std::to_string(result.at("ended").get<Epoch>()) + "-" + code + ".json";
        std::error_code ec;
        fs::rename(record(code),root_ / "finished" / name,ec);
        if (ec) std::cerr << "Completed game retained in active directory.\n";
    }
    void pulse(Epoch time) {
        if (enabled() && time >= heartbeat_ + 2000) {
            write(root_ / "heartbeat",Json{{"time",time}});
            heartbeat_ = time;
        }
    }
    template<class Restore> void load(Restore restore) {
        if (!enabled()) return;
        auto marker = root_ / "heartbeat";
        Epoch last = fs::exists(marker) ? read_record(marker,128).at("time").get<Epoch>() : 0;
        for (const auto& entry : fs::directory_iterator(root_)) {
            auto code = entry.path().stem().string();
            if (entry.path().extension() != ".json" || code.size() != 6 ||
                code.find_first_not_of("0123456789") != string::npos) continue;
            const Json data = read_record(entry.path(),2*1024*1024);
            require(data.at("room") == code);
            if (data.contains("ended")) archive(code,data);
            else restore(data,last);
        }
    }
};
} // namespace overheat::online
