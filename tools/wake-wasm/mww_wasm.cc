// The box's wake-word path (clavarium-gambeli main/mww.cc), for WebAssembly: the same micro-frontend
// (esphome/esp-micro-speech-features 1.2.3) with the same settings and int8 scaling, the same 3-frame
// stride, and TensorFlow Lite Micro (espressif/esp-tflite-micro, reference kernels, no ESP-NN) with
// the same op resolver, arena and resource variables. One detector, the microphone one.
#include <cstring>
#include <cstdlib>
#include <algorithm>
#include <emscripten/emscripten.h>
#include "frontend.h"
#include "frontend_util.h"
#include "tensorflow/lite/micro/micro_interpreter.h"
#include "tensorflow/lite/micro/micro_mutable_op_resolver.h"
#include "tensorflow/lite/micro/micro_allocator.h"
#include "tensorflow/lite/micro/micro_resource_variable.h"
#include "tensorflow/lite/schema/schema_generated.h"

static const int FEATURES = 40;
static const size_t ARENA = 32 * 1024;

static FrontendConfig config;
static FrontendState state;
static tflite::MicroMutableOpResolver<20> ops;
static tflite::MicroInterpreter *interpreter;
static uint8_t *model_copy, *arena, *var_arena;
static int stride_step;
static bool ops_added, front_ready;

// Last feed's outputs, read by JS through the getters below.
static uint8_t probs[4096];
static int8_t feats[4096 * FEATURES];
static uint16_t raw_feats[4096 * FEATURES];
static int n_probs, n_feats;

static bool add_ops()   // same list and order as mww.cc
{
    return ops.AddCallOnce() == kTfLiteOk && ops.AddVarHandle() == kTfLiteOk && ops.AddReshape() == kTfLiteOk &&
           ops.AddReadVariable() == kTfLiteOk && ops.AddStridedSlice() == kTfLiteOk && ops.AddConcatenation() == kTfLiteOk &&
           ops.AddAssignVariable() == kTfLiteOk && ops.AddConv2D() == kTfLiteOk && ops.AddMul() == kTfLiteOk &&
           ops.AddAdd() == kTfLiteOk && ops.AddMean() == kTfLiteOk && ops.AddFullyConnected() == kTfLiteOk &&
           ops.AddLogistic() == kTfLiteOk && ops.AddQuantize() == kTfLiteOk && ops.AddDepthwiseConv2D() == kTfLiteOk &&
           ops.AddAveragePool2D() == kTfLiteOk && ops.AddMaxPool2D() == kTfLiteOk && ops.AddPad() == kTfLiteOk &&
           ops.AddPack() == kTfLiteOk && ops.AddSplitV() == kTfLiteOk;
}

static void fill_config()   // mww_start() settings
{
    config.window.size_ms = 30;
    config.window.step_size_ms = 10;
    config.filterbank.num_channels = FEATURES;
    config.filterbank.lower_band_limit = 125.0f;
    config.filterbank.upper_band_limit = 7500.0f;
    config.noise_reduction.smoothing_bits = 10;
    config.noise_reduction.even_smoothing = 0.025f;
    config.noise_reduction.odd_smoothing = 0.06f;
    config.noise_reduction.min_signal_remaining = 0.05f;
    config.pcan_gain_control.enable_pcan = 1;
    config.pcan_gain_control.strength = 0.95f;
    config.pcan_gain_control.offset = 80.0f;
    config.pcan_gain_control.gain_bits = 21;
    config.log_scale.enable_log = 1;
    config.log_scale.scale_shift = 6;
}

extern "C" {

// Returns the model's stride (frames per call), or a negative error.
EMSCRIPTEN_KEEPALIVE int mww_init(const uint8_t *bytes, int len)
{
    if (!ops_added) { if (!add_ops()) return -1; ops_added = true; }
    if (!front_ready) {
        fill_config();
        if (!FrontendPopulateState(&config, &state, 16000)) return -2;
        front_ready = true;
    } else FrontendReset(&state);
    if (interpreter) { delete interpreter; interpreter = nullptr; }
    free(model_copy); free(arena); free(var_arena);
    model_copy = (uint8_t *)aligned_alloc(16, (len + 15) / 16 * 16);
    memcpy(model_copy, bytes, len);
    const tflite::Model *model = tflite::GetModel(model_copy);
    if (model->version() != TFLITE_SCHEMA_VERSION) return -3;
    arena = (uint8_t *)aligned_alloc(16, ARENA);
    var_arena = (uint8_t *)aligned_alloc(16, 1024);
    tflite::MicroAllocator *ma = tflite::MicroAllocator::Create(var_arena, 1024);
    tflite::MicroResourceVariables *mrv = tflite::MicroResourceVariables::Create(ma, 20);
    interpreter = new tflite::MicroInterpreter(model, ops, arena, ARENA, mrv);
    if (interpreter->AllocateTensors() != kTfLiteOk) return -4;
    stride_step = 0;
    return interpreter->input(0)->dims->data[1];
}

// Like mww_reset() on the box: fresh noise estimate and streaming state.
EMSCRIPTEN_KEEPALIVE void mww_reset(void)
{
    if (!interpreter) return;
    FrontendReset(&state);
    interpreter->Reset();
    stride_step = 0;
}

// Feeds int16 PCM at 16 kHz; returns the number of model calls (their uint8 outputs: mww_probs()).
EMSCRIPTEN_KEEPALIVE int mww_feed(const int16_t *pcm, int n)
{
    n_probs = 0; n_feats = 0;
    if (!interpreter) return -1;
    while (n > 0) {
        size_t used = 0;
        FrontendOutput o = FrontendProcessSamples(&state, pcm, n, &used);
        pcm += used; n -= used;
        if (o.size == FEATURES && n_feats < 4096) {
            int8_t f[FEATURES];
            for (int i = 0; i < FEATURES; i++) {
                int32_t v = ((o.values[i] * 256) + 333) / 666 - 128;   // mww.cc's scaling
                f[i] = (int8_t)std::min<int32_t>(127, std::max<int32_t>(-128, v));
                raw_feats[n_feats * FEATURES + i] = o.values[i];
            }
            memcpy(feats + n_feats * FEATURES, f, FEATURES); n_feats++;
            TfLiteTensor *input = interpreter->input(0);
            int stride = input->dims->data[1];
            stride_step %= stride;
            memmove(tflite::GetTensorData<int8_t>(input) + FEATURES * stride_step, f, FEATURES);
            if (++stride_step >= stride) {
                if (interpreter->Invoke() != kTfLiteOk) return -2;
                if (n_probs < 4096) probs[n_probs++] = interpreter->output(0)->data.uint8[0];
            }
        }
        if (used == 0) break;
    }
    return n_probs;
}

// Check only: one model call on given int8 inputs (stride x 40), skipping the front end. Returns the uint8 output.
EMSCRIPTEN_KEEPALIVE int mww_invoke(const int8_t *input)
{
    TfLiteTensor *t = interpreter->input(0);
    memcpy(tflite::GetTensorData<int8_t>(t), input, t->dims->data[1] * FEATURES);
    if (interpreter->Invoke() != kTfLiteOk) return -1;
    return interpreter->output(0)->data.uint8[0];
}

EMSCRIPTEN_KEEPALIVE const uint8_t *mww_probs(void) { return probs; }
EMSCRIPTEN_KEEPALIVE int mww_n_feats(void) { return n_feats; }
EMSCRIPTEN_KEEPALIVE const int8_t *mww_feats(void) { return feats; }
EMSCRIPTEN_KEEPALIVE const uint16_t *mww_raw_feats(void) { return raw_feats; }

}
