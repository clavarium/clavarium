#pragma once
#include <stdint.h>
#include "esp_log.h"
typedef uint32_t TickType_t;
#define pdMS_TO_TICKS(ms) ((TickType_t)(ms))
#define pdPASS 1
#define tskNO_AFFINITY (-1)
