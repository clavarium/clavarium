#pragma once
/* One tick a millisecond; a task runs at once, in the caller's thread (cli.c waits for its answer anyway). */
#include "FreeRTOS.h"
static inline TickType_t xTaskGetTickCount(void) { return esp_log_timestamp(); }
static inline int xTaskCreatePinnedToCore(void (*fn)(void *), const char *name, int stack, void *arg, int prio, void *handle, int core)
{ (void)name; (void)stack; (void)prio; (void)handle; (void)core; fn(arg); return pdPASS; }
static inline void vTaskDelete(void *task) { (void)task; }
