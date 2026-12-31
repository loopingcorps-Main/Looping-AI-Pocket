#include "whisper.h"
#include <emscripten/emscripten.h>
#include <string>
#include <cstring>
#include <cmath>
#include <cstdint>
#include <vector>
#include <algorithm>

static std::string transcript;
extern "C" {
EMSCRIPTEN_KEEPALIVE
const char * pocket_transcribe(const void * model, int model_length, const int16_t * audio, int count, int language) {
    transcript.clear();
    if (!model || model_length <= 0 || model_length > 256 * 1024 * 1024 || !audio || count < 1600 || count > 320000 || (language != 0 && language != 1)) return nullptr;
    auto ctx_params = whisper_context_default_params();
    ctx_params.use_gpu = false;
    whisper_context * ctx = whisper_init_from_buffer_with_params(const_cast<void *>(model), model_length, ctx_params);
    if (!ctx) return nullptr;
    std::vector<float> samples(count);
    for (int i = 0; i < count; ++i) samples[i] = static_cast<float>(audio[i]) / 32768.0f;
    auto params = whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
    params.n_threads = 1;
    params.language = language == 1 ? "fr" : "en";
    params.translate = false;
    params.no_context = true;
    params.print_progress = false;
    params.print_realtime = false;
    params.print_timestamps = false;
    params.print_special = false;
    params.suppress_blank = true;
    const int rc = whisper_full(ctx, params, samples.data(), count);
    if (rc == 0) {
      const int segments = whisper_full_n_segments(ctx);
      for (int i = 0; i < segments; ++i) {
        const char * segment = whisper_full_get_segment_text(ctx, i);
        if (segment) transcript.append(segment);
        if (transcript.size() > 16000) { transcript.clear(); break; }
      }
    }
    std::fill(samples.begin(), samples.end(), 0.0f);
    whisper_free(ctx);
    return rc == 0 && !transcript.empty() ? transcript.c_str() : nullptr;
}
}

