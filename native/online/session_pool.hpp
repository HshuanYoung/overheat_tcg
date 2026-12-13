#pragma once
#include "wire.hpp"
#include <overheat/full.hpp>
#include <algorithm>
#include <condition_variable>
#include <future>
#include <mutex>
#include <queue>
#include <thread>
#include <vector>

namespace overheat::online {

// Socket and room state stay on the event loop. A public duel's VM has exactly
// one owner and is moved back only after both projections have been produced.
struct Step {
    std::unique_ptr<FullSession> engine;
    Json views = Json::array();
};
class SessionPool {
    using Session = std::unique_ptr<FullSession>;
    using Job = std::packaged_task<Step()>;
    std::mutex lock_;
    std::condition_variable ready_;
    std::queue<Job> jobs_, actions_;
    unsigned burst_ = 0;
    std::vector<std::thread> threads_;
    bool stopping_ = false;

    void run() {
        while (true) {
            Job job;
            {
                std::unique_lock<std::mutex> guard(lock_);
                ready_.wait(guard,[this]{ return stopping_ || !jobs_.empty() || !actions_.empty(); });
                if (stopping_) return;
                // Keep live decisions responsive during a simultaneous login
                // burst. Still let new and retiring games make progress.
                const bool active = !actions_.empty() && (jobs_.empty() || burst_ < 4);
                auto& queue = active ? actions_ : jobs_;
                burst_ = active ? burst_ + 1 : 0;
                job = std::move(queue.front());
                queue.pop();
            }
            job();
        }
    }
    void submit(Job job, bool active = false) {
        {
            std::lock_guard<std::mutex> guard(lock_);
            (active ? actions_ : jobs_).push(std::move(job));
        }
        ready_.notify_one();
    }
    void stop() {
        {
            std::lock_guard<std::mutex> guard(lock_);
            stopping_ = true;
        }
        ready_.notify_all();
        for (auto& thread : threads_) thread.join();
    }
public:
    SessionPool() {
        try {
            auto count = std::clamp(std::thread::hardware_concurrency(),1u,4u);
            while (threads_.size() < count) threads_.emplace_back(&SessionPool::run,this);
        } catch (...) {
            stop();
            throw;
        }
    }
    ~SessionPool() { stop(); }

    std::future<Step> resolve(Session instance, const Json& command) {
        const bool active = instance != nullptr;
        Job job([vm=std::move(instance),text=command.dump()]() mutable {
            if (!vm) vm = std::make_unique<FullSession>();
            Step step;
            step.engine = std::move(vm);
            // A failed action must not expose the acting player's menu.
            if (parse(step.engine->dispatch(text)).at("error") != "") return step;
            for (int seat = 0; seat < 2; ++seat) {
                Json req = {{"op","project"},{"seat",seat}};
                auto v = parse(step.engine->dispatch(req.dump()));
                require(v.at("error") == "");
                step.views.push_back(std::move(v));
            }
            return step;
        });
        auto result = job.get_future();
        submit(std::move(job),active);
        return result;
    }
    void retire(Session instance) {
        if (instance) submit(Job([vm=std::move(instance)]() mutable {
            vm.reset();
            return Step{};
        }));
    }
};
} // namespace overheat::online
