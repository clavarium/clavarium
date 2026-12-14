#!/bin/bash
# Builds web/wake/mww.js + web/wake/mww.wasm: the box's micro-frontend + TFLite Micro (reference kernels) + mww_wasm.cc.
# Needs: EMSDK = an emsdk folder with 4.0.10 active (./emsdk install 4.0.10 && ./emsdk activate 4.0.10)
#        COMPONENTS = the gambeli build's managed_components folder (espressif__esp-tflite-micro 1.4.1,
#                     esphome__esp-micro-speech-features 1.2.3), as fetched by idf.py for main/idf_component.yml.
#        OBJ = a scratch folder for object files (default /var/tmp/mww2/obj). One job at a time (-j1).
# OPT (default -Oz) sets the optimisation level of everything.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
out=$(cd "$here/../../web/wake" && pwd)
: "${EMSDK:?set EMSDK}" "${COMPONENTS:?set COMPONENTS}"
OBJ=${OBJ:-/var/tmp/mww2/obj}; OPT=${OPT:--Oz}
source "$EMSDK/emsdk_env.sh" >/dev/null 2>&1
T=$COMPONENTS/espressif__esp-tflite-micro; F=$COMPONENTS/esphome__esp-micro-speech-features
K=$T/tensorflow/lite/micro/kernels; M=$T/tensorflow/lite/micro
mkdir -p "$OBJ/$OPT"

# TFLite Micro core (same list as the component's CMakeLists.txt, generic micro_time.cc instead of esp/).
core="debug_log flatbuffer_utils memory_helpers micro_allocation_info micro_allocator micro_context
  micro_interpreter_context micro_interpreter_graph micro_interpreter micro_log micro_op_resolver micro_profiler
  micro_resource_variable micro_time micro_utils recording_micro_allocator system_setup
  memory_planner/greedy_memory_planner memory_planner/linear_memory_planner
  arena_allocator/non_persistent_arena_buffer_allocator arena_allocator/persistent_arena_buffer_allocator
  arena_allocator/recording_single_arena_buffer_allocator arena_allocator/single_arena_buffer_allocator
  tflite_bridge/flatbuffer_conversions_bridge tflite_bridge/micro_error_reporter"
# Only the kernels of mww.cc's op resolver (reference versions: the esp_nn/ folder is left out).
kernels="call_once var_handle read_variable assign_variable reshape reshape_common strided_slice strided_slice_common
  concatenation conv conv_common mul mul_common add add_common reduce reduce_common fully_connected
  fully_connected_common logistic logistic_common quantize quantize_common depthwise_conv depthwise_conv_common
  pooling pooling_common pad pad_common pack split_v kernel_util micro_tensor_utils activations_common
  decompress decompress_common"
srcs=()
for f in $core; do srcs+=("$M/$f.cc"); done
for f in $kernels; do srcs+=("$K/$f.cc"); done
srcs+=("$T/tensorflow/lite/kernels/kernel_util.cc" "$T/tensorflow/lite/core/c/common.cc"
  "$T/tensorflow/lite/core/api/flatbuffer_conversions.cc" "$T/tensorflow/lite/core/api/tensor_utils.cc"
  "$T/tensorflow/lite/kernels/internal/common.cc" "$T/tensorflow/lite/kernels/internal/quantization_util.cc"
  "$T/tensorflow/lite/kernels/internal/portable_tensor_utils.cc" "$T/tensorflow/lite/kernels/internal/tensor_utils.cc"
  "$T/tensorflow/lite/kernels/internal/tensor_ctypes.cc"
  "$T/tensorflow/lite/kernels/internal/reference/portable_tensor_utils.cc"
  "$T/tensorflow/compiler/mlir/lite/core/api/error_reporter.cc" "$T/tensorflow/compiler/mlir/lite/schema/schema_utils.cc")
for f in "$F"/src/*.c; do srcs+=("$f"); done
srcs+=("$here/mww_wasm.cc")

inc=(-I"$T" -I"$T/third_party/gemmlowp" -I"$T/third_party/flatbuffers/include" -I"$T/third_party/ruy"
  -I"$F/include" -I"$F/src")
defs=(-DTF_LITE_STATIC_MEMORY -DTF_LITE_DISABLE_X86_NEON -DNDEBUG)
# No build folder in the output: its error strings name the sources (the leak guard refuses a home path).
maps=(-ffile-prefix-map="$COMPONENTS"=components -ffile-prefix-map="$here"=wake-wasm)
objs=()
for s in "${srcs[@]}"; do
  [ -f "$s" ] || { echo "skip (absent): $s"; continue; }
  o="$OBJ/$OPT/$(echo "${s#"$COMPONENTS"/}" | tr '/' '_').o"
  [ "$s" = "$here/mww_wasm.cc" ] && o="$OBJ/$OPT/mww_wasm.o"
  objs+=("$o")
  [ -f "$o" ] && [ "$o" -nt "$s" ] && continue
  echo "cc $(basename "$s")"
  case "$s" in
    *.c) emcc $OPT "${maps[@]}" "${defs[@]}" "${inc[@]}" -c "$s" -o "$o" ;;
    *)   em++ $OPT -std=gnu++17 -fno-rtti -fno-exceptions -fno-threadsafe-statics "${maps[@]}" "${defs[@]}" "${inc[@]}" -c "$s" -o "$o" ;;
  esac
done
em++ $OPT "${objs[@]}" -o "$out/mww.js" \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createMww -sENVIRONMENT=web,worker \
  -sALLOW_MEMORY_GROWTH=0 -sINITIAL_MEMORY=1MB -sSTACK_SIZE=64KB -sFILESYSTEM=0 \
  -sEXPORTED_FUNCTIONS=_mww_init,_mww_reset,_mww_feed,_mww_probs,_mww_n_feats,_mww_feats,_mww_raw_feats,_mww_invoke,_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAP16,HEAP8,HEAPU16
chmod 644 "$out/mww.wasm"; ls -l "$out/mww.js" "$out/mww.wasm"
