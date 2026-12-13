#include "rooms.hpp"

#include <websocketpp/config/asio_no_tls.hpp>
#include <websocketpp/server.hpp>

#include <charconv>
#include <chrono>
#include <iostream>
#include <map>
#include <memory>
#include <set>
#include <stdexcept>
#include <system_error>

namespace overheat::online {
namespace {
namespace status = websocketpp::close::status;
using Server = websocketpp::server<websocketpp::config::asio>;
using Handle = websocketpp::connection_hdl;
using Id = std::uint64_t;
using Time = std::int64_t;

constexpr std::size_t max_connections = 160;
constexpr std::size_t max_message = 2 * 1024 * 1024;
constexpr std::size_t max_queue = 8 * 1024 * 1024;
constexpr Time first_frame_ms = 10000;
constexpr Time ping_ms = 15000;
constexpr Time pong_deadline_ms = 45000;

Time now_ms() {
    using namespace std::chrono;
    return duration_cast<milliseconds>(steady_clock::now().time_since_epoch()).count();
}

struct Peer {
    Server::connection_ptr socket;
    Time opened;
    Time last_ping = opened;
    Time last_pong = opened;
    bool received = false;
    bool closing = false;
    unsigned queued_frames = 0;

    void close(status::value code, const std::string &reason) {
        if (closing) return;
        closing = true;
        std::error_code ec;
        socket->close(code, reason, ec);
        if (ec) socket->get_raw_socket().close(ec);
    }

    // The library counts payload bytes waiting behind the active write. Also
    // cap small frames (including automatic pongs) until that queue drains.
    bool reserve(std::size_t bytes) {
        if (closing) return false;
        const auto waiting = socket->get_buffered_amount();
        if (!waiting) queued_frames = 0;
        if (bytes > max_message || waiting > max_queue - bytes || ++queued_frames > 512) {
            close(status::policy_violation, "send queue limit");
            return false;
        }
        return true;
    }
};

// All callbacks and Rooms calls run on the one thread that enters run().
class Transport {
    Rooms &rooms_;
    Server server_;
    std::set<Handle, std::owner_less<Handle>> accepted_;
    std::map<Id, Peer> peers_;
    Id next_ = 1;

    void deliver(const std::vector<Delivery> &messages) {
        for (const auto &message : messages) {
            auto it = peers_.find(message.id);
            if (it == peers_.end()) continue;
            auto &peer = it->second;
            if (!message.text.empty() && peer.reserve(message.text.size())) {
                const auto type = message.binary ? websocketpp::frame::opcode::binary
                                                 : websocketpp::frame::opcode::text;
                if (peer.socket->send(message.text, type))
                    peer.close(status::internal_endpoint_error, "send failed");
            }
            if (message.close)
                peer.close(status::normal, message.reason.empty() ? "session ended" : message.reason);
        }
    }

    void receive(Id id, const Server::message_ptr &message) {
        auto it = peers_.find(id);
        if (it == peers_.end() || it->second.closing) return;
        auto &peer = it->second;
        if (message->get_opcode() != websocketpp::frame::opcode::text) {
            peer.close(status::unsupported_data, "text required");
            return;
        }
        peer.received = true;
        try {
            deliver(rooms_.receive(id, message->get_payload(), now_ms()));
        } catch (...) {
            // Never log a frame, ticket, or parser diagnostic containing input.
            peer.close(status::internal_endpoint_error, "request failed");
        }
    }

    void accept(Handle h) {
        std::error_code ec;
        auto socket = server_.get_con_from_hdl(h, ec);
        if (ec) return;
        // Count the TCP handshake too. Weak handles cover abandoned handshakes
        // and ordinary HTTP requests, which have no WebSocket close callback.
        if (accepted_.size() >= max_connections) {
            for (auto i = accepted_.begin(); i != accepted_.end();) {
                if (i->expired()) i = accepted_.erase(i);
                else ++i;
            }
        }
        if (accepted_.size() >= max_connections) {
            socket->get_raw_socket().close(ec);
            return;
        }
        accepted_.insert(h);
        socket->get_raw_socket().set_option(asio::ip::tcp::no_delay(true), ec);
    }

    void open(Handle h) {
        const auto id = next_++;
        auto socket = server_.get_con_from_hdl(h);
        peers_.emplace(id, Peer{socket, now_ms()});
        socket->set_message_handler([this,id](Handle, Server::message_ptr msg) {
            receive(id, msg);
        });
        socket->set_ping_handler([this,id](Handle, const std::string &data) {
            auto it = peers_.find(id);
            return it != peers_.end() && it->second.reserve(data.size());
        });
        socket->set_pong_handler([this,id](Handle, const std::string &data) {
            auto it = peers_.find(id);
            if (it != peers_.end() && data == "oh") it->second.last_pong = now_ms();
        });
        socket->set_close_handler([this,id](Handle hdl) {
            accepted_.erase(hdl);
            if (!peers_.erase(id)) return;
            try {
                deliver(rooms_.disconnect(id, now_ms()));
            } catch (...) {
                std::cerr << "Room disconnect failed\n";
            }
        });
    }

    void schedule() {
        server_.set_timer(10, [this](const std::error_code &error) {
            if (error) return;
            const auto now = now_ms();
            try {
                deliver(rooms_.tick(now));
            } catch (...) {
                std::cerr << "Room tick failed\n";
            }
            for (auto &[id, peer] : peers_) {
                if (peer.closing) continue;
                if (!peer.received && now - peer.opened >= first_frame_ms) {
                    peer.close(status::policy_violation, "first message timeout");
                } else if (now - peer.last_pong >= pong_deadline_ms) {
                    peer.close(status::going_away, "heartbeat timeout");
                } else if (now - peer.last_ping >= ping_ms && peer.reserve(2)) {
                    std::error_code ec;
                    peer.socket->ping("oh", ec);
                    peer.last_ping = now;
                    if (ec) peer.close(status::going_away, "ping failed");
                }
            }
            schedule();
        });
    }

public:
    explicit Transport(Rooms &rooms) : rooms_(rooms) {}

    void run(const asio::ip::tcp::endpoint &address) {
        server_.clear_access_channels(websocketpp::log::alevel::all);
        server_.clear_error_channels(websocketpp::log::elevel::all);
        server_.init_asio();
#ifndef _WIN32
        server_.set_reuse_addr(true);
#endif
        server_.set_max_message_size(max_message);
        server_.set_max_http_body_size(0);
        server_.set_open_handshake_timeout(5000);
        server_.set_close_handshake_timeout(2000);
        server_.set_tcp_pre_init_handler([this](Handle h) { accept(h); });
        server_.set_fail_handler([this](Handle h) { accepted_.erase(h); });
        server_.set_open_handler([this](Handle h) { open(h); });
        server_.listen(address);
        std::error_code ec;
        const auto local = server_.get_local_endpoint(ec);
        if (ec) throw std::system_error(ec);
        server_.start_accept();
        schedule();
        std::cout << "LISTENING " << local << std::endl;
        server_.run();
    }
};

asio::ip::tcp::endpoint parse_address(int argc, char **argv) {
    auto address = asio::ip::make_address("127.0.0.1");
    unsigned short port = 19771;
    for (int i = 1; i < argc; ++i) {
        const std::string_view key(argv[i]);
        if (++i == argc) throw std::invalid_argument("missing argument");
        const std::string_view value(argv[i]);
        if (key == "--bind") {
            address = asio::ip::make_address(argv[i]);
        } else if (key == "--port") {
            const auto end = value.data() + value.size();
            auto result = std::from_chars(value.data(), end, port);
            if (result.ec != std::errc{} || result.ptr != end)
                throw std::invalid_argument("invalid port");
        } else {
            throw std::invalid_argument("unknown option");
        }
    }
    return {address, port};
}
} // namespace
} // namespace overheat::online

int main(int argc, char **argv) {
    using namespace overheat::online;
    const char *usage = "Usage: overheat_online --local | [--bind 127.0.0.1] [--port 19771]\n";
    const bool demo = argc == 2 && std::string_view(argv[1]) == "--local";
    if (argc == 2 && std::string_view(argv[1]) == "--help") {
        std::cout << usage;
        return 0;
    }
    asio::ip::tcp::endpoint address;
    try {
        address = parse_address(demo ? 1 : argc, argv);
    } catch (...) {
        std::cerr << usage;
        return 2;
    }
    try {
        auto rooms = demo ? std::make_unique<Rooms>(std::cout) : std::make_unique<Rooms>();
        try {
            Transport(*rooms).run(address);
        } catch (const std::exception &error) {
            std::cerr << "WebSocket service failed: " << error.what() << '\n';
            return 1;
        }
    } catch (...) {
        std::cerr << "Room configuration failed. Check OVERHEAT_TICKETS.\n";
        return 1;
    }
    return 0;
}
