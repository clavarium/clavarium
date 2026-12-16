#pragma once
#include <stddef.h>
#include <sys/random.h>
static inline void esp_fill_random(void *out, size_t len) { while (len) { ssize_t n = getrandom(out, len, 0); if (n <= 0) continue; out = (char *)out + n; len -= (size_t)n; } }
