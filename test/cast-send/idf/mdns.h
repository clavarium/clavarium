#pragma once
/* The search answers the one TV named on the command line (cli.c). */
#include <stdint.h>
#include <stdio.h>
#include "esp_err.h"
typedef struct { uint32_t addr; } esp_ip4_addr_t;
#define ESP_IPADDR_TYPE_V4 0
typedef struct { union { esp_ip4_addr_t ip4; } u_addr; uint8_t type; } esp_ip_addr_t;
typedef struct mdns_ip_addr_s { esp_ip_addr_t addr; struct mdns_ip_addr_s *next; } mdns_ip_addr_t;
typedef struct { const char *key; const char *value; } mdns_txt_item_t;
typedef struct mdns_result_s { struct mdns_result_s *next; const char *instance_name; const char *hostname; uint16_t port;
    mdns_txt_item_t *txt; size_t txt_count; mdns_ip_addr_t *addr; } mdns_result_t;
#define IPSTR "%d.%d.%d.%d"
#define IP2STR(ip) (int)((ip)->addr & 0xff), (int)(((ip)->addr >> 8) & 0xff), (int)(((ip)->addr >> 16) & 0xff), (int)(((ip)->addr >> 24) & 0xff)
esp_err_t mdns_query_ptr(const char *service, const char *proto, uint32_t timeout, size_t max, mdns_result_t **out);
esp_err_t mdns_query_a(const char *host, uint32_t timeout, esp_ip4_addr_t *out);
void mdns_query_results_free(mdns_result_t *r);
