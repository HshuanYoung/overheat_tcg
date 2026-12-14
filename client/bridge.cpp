#include <overheat/session.hpp>
#include <overheat/share.hpp>
#include <overheat/full.hpp>
#include <godot_cpp/classes/ref_counted.hpp>
#include <godot_cpp/core/class_db.hpp>
#include <godot_cpp/godot.hpp>
#include <godot_cpp/variant/packed_int64_array.hpp>
#include <godot_cpp/variant/packed_string_array.hpp>
#include <cstdint>
#include <exception>
#include <memory>
#include <string>
#include <vector>

namespace {
using namespace godot;

// One engine session per Godot instance. Only UTF-8 snapshots and instance IDs
// cross this boundary; card rules, costs and legality stay in the shared core.
class OverheatSession final : public RefCounted {
    GDCLASS(OverheatSession, RefCounted)
    overheat::Session session;

    static String text(const std::string &value) {
        return String::utf8(value.data(), static_cast<int64_t>(value.size()));
    }

protected:
    static void _bind_methods() {
        ClassDB::bind_method(D_METHOD("start", "scenario", "seed"), &OverheatSession::start);
        ClassDB::bind_method(D_METHOD("apply", "revision", "ids"), &OverheatSession::apply);
        ClassDB::bind_method(D_METHOD("view"), &OverheatSession::view);
        ClassDB::bind_method(D_METHOD("catalog", "scenario"), &OverheatSession::catalog);
        ClassDB::bind_method(D_METHOD("share_code", "scenario"), &OverheatSession::share_code);
        ClassDB::bind_method(D_METHOD("save"), &OverheatSession::save);
        ClassDB::bind_method(D_METHOD("restore", "snapshot"), &OverheatSession::restore);
    }

public:
    String start(const String &scenario, int64_t seed) {
        return text(session.start(scenario.utf8().get_data(), static_cast<uint32_t>(seed)));
    }
    String apply(int64_t revision, const PackedInt64Array &ids) {
        std::vector<uint32_t> choices;
        choices.reserve(ids.size());
        for (int64_t i = 0; i < ids.size(); ++i) {
            choices.push_back(static_cast<uint32_t>(ids[i]));
        }
        return text(session.apply(static_cast<uint32_t>(revision), choices));
    }
    String view() const { return text(session.view()); }
    String catalog(const String &scenario) const { return text(session.catalog(scenario.utf8().get_data())); }
    String share_code(const String &scenario) const { return text(session.share_code(scenario.utf8().get_data())); }
    String save() const { return text(session.save()); }
    bool restore(const String &snapshot) {
        const CharString bytes = snapshot.utf8();
        return session.restore(std::string(bytes.get_data(), bytes.length()));
    }
};

// Keep the full library lazy: P1 exercises and the four compact preset
// sessions never allocate a Lua world for the entire card pool.
class OverheatFullSession final : public RefCounted {
    GDCLASS(OverheatFullSession, RefCounted)
    std::unique_ptr<overheat::FullSession> session;
    String error;

    static std::string utf8(const String &input) {
        auto bytes = input.utf8();
        return std::string(bytes.get_data(), bytes.length());
    }
    bool valid(const overheat::DeckRefs &deck) {
        using overheat::DeckIssue;
        switch (overheat::validate_deck(deck)) {
            case DeckIssue::None: return true;
            case DeckIssue::GodMarkLimit: error = "god"; break;
            case DeckIssue::GroupLimit: error = "copies"; break;
            case DeckIssue::MixedVersions: error = "versions"; break;
            case DeckIssue::Size: error = "size"; break;
            default: error = "unknown"; break;
        }
        return false;
    }

protected:
    static void _bind_methods() {
        ClassDB::bind_method(D_METHOD("dispatch", "request"), &OverheatFullSession::dispatch);
        ClassDB::bind_method(D_METHOD("pack_version"), &OverheatFullSession::pack_version);
        ClassDB::bind_method(D_METHOD("decode_code", "code"), &OverheatFullSession::decode_code);
        ClassDB::bind_method(D_METHOD("encode_code", "refs", "first_ohr"), &OverheatFullSession::encode_code, DEFVAL(false));
        ClassDB::bind_method(D_METHOD("last_error"), &OverheatFullSession::last_error);
    }

public:
    String last_error() const { return error; }
    String pack_version() const {
        const auto digest = overheat::FullSession::pack_version();
        return String::utf8(digest.data(), static_cast<int64_t>(digest.size()));
    }
    String dispatch(const String &request) {
        error = String();
        try {
            if (!session) session = std::make_unique<overheat::FullSession>();
            auto result = session->dispatch(utf8(request));
            return String::utf8(result.data(), static_cast<int64_t>(result.size()));
        } catch (const std::exception &e) {
            error = String::utf8(e.what());
            return {};
        }
    }
    PackedStringArray decode_code(const String &code) {
        error = String();
        PackedStringArray out;
        try {
            const auto refs = overheat::decode_deck(utf8(code));
            if (valid(refs)) {
                for (const auto &ref : refs) out.push_back(String::utf8(ref.c_str()));
            }
        } catch (const std::exception &) { error = "invalid"; }
        return out;
    }
    String encode_code(const PackedStringArray &refs, bool first_ohr) {
        error = String();
        try {
            overheat::DeckRefs deck;
            for (int64_t i = 0; i < refs.size(); ++i) deck.push_back(utf8(refs[i]));
            const auto catalog = first_ohr ? overheat::Catalog::FirstOhr : overheat::Catalog::Current;
            if (valid(deck)) return String::utf8(overheat::encode_deck(deck, catalog).c_str());
        } catch (const std::exception &) { error = "invalid"; }
        return {};
    }
};

void initialize(ModuleInitializationLevel level) {
    if (level == MODULE_INITIALIZATION_LEVEL_SCENE) {
        GDREGISTER_CLASS(OverheatSession);
        GDREGISTER_CLASS(OverheatFullSession);
    }
}

void terminate(ModuleInitializationLevel) {}
} // namespace

extern "C" GDExtensionBool GDE_EXPORT overheat_init(
    GDExtensionInterfaceGetProcAddress get_proc, GDExtensionClassLibraryPtr library,
    GDExtensionInitialization *initialization) {
    godot::GDExtensionBinding::InitObject entry(get_proc, library, initialization);
    entry.register_initializer(initialize);
    entry.register_terminator(terminate);
    entry.set_minimum_library_initialization_level(godot::MODULE_INITIALIZATION_LEVEL_SCENE);
    return entry.init();
}
