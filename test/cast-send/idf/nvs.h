#pragma once
/* Pins kept for this run only: each run of the CLI meets a TV for the first time (as a box after a reset). */
#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include "esp_err.h"
typedef int nvs_handle_t;
typedef enum { NVS_READONLY, NVS_READWRITE } nvs_open_mode_t;
static char nvs_key_[16]; static uint8_t nvs_val_[32]; static int nvs_has_;
static inline esp_err_t nvs_open(const char *ns, nvs_open_mode_t m, nvs_handle_t *h) { (void)ns; (void)m; *h = 1; return ESP_OK; }
static inline esp_err_t nvs_get_blob(nvs_handle_t h, const char *k, void *out, size_t *len)
{ (void)h; if (!nvs_has_ || strcmp(k, nvs_key_)) return ESP_ERR_NVS_NOT_FOUND; memcpy(out, nvs_val_, 32); *len = 32; return ESP_OK; }
static inline esp_err_t nvs_set_blob(nvs_handle_t h, const char *k, const void *v, size_t len)
{ (void)h; if (len != 32) return ESP_FAIL; strncpy(nvs_key_, k, 15); memcpy(nvs_val_, v, 32); nvs_has_ = 1; return ESP_OK; }
static inline esp_err_t nvs_commit(nvs_handle_t h) { (void)h; return ESP_OK; }
static inline void nvs_close(nvs_handle_t h) { (void)h; }
