/* cast-send IP PORT URL TYPE [DEVICE]: the firmware's own TV sender (clavarium-gambeli main/cast.c and
   castmsg.c, unchanged), built for this computer with the shims of idf/, run once as a box would on cast.show.
   It prints the box's answer (cast.done or cast.failed, JSON) on one line; its log goes to standard error. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <arpa/inet.h>
#include <stdbool.h>
#include "cJSON.h"
#include "mdns.h"
#include "psa/crypto.h"

void cast_command(const char *t, const char *id, const cJSON *m);

static const char *tv_id = "tv", *tv_ip; static uint16_t tv_port;
static mdns_txt_item_t txt[3]; static mdns_ip_addr_t addr; static mdns_result_t found;

esp_err_t mdns_query_ptr(const char *service, const char *proto, uint32_t timeout, size_t max, mdns_result_t **out)
{
    (void)service; (void)proto; (void)timeout; (void)max;
    txt[0] = (mdns_txt_item_t){ "id", tv_id }; txt[1] = (mdns_txt_item_t){ "fn", "Simulated TV" }; txt[2] = (mdns_txt_item_t){ "md", "cast-send" };
    struct in_addr a; if (inet_pton(AF_INET, tv_ip, &a) != 1) return ESP_FAIL;
    addr = (mdns_ip_addr_t){ .addr = { .u_addr.ip4.addr = a.s_addr, .type = ESP_IPADDR_TYPE_V4 } };
    found = (mdns_result_t){ .instance_name = "Simulated TV", .hostname = "tv.local", .port = tv_port, .txt = txt, .txt_count = 3, .addr = &addr };
    *out = &found;
    return ESP_OK;
}
esp_err_t mdns_query_a(const char *host, uint32_t timeout, esp_ip4_addr_t *out) { (void)host; (void)timeout; (void)out; return ESP_FAIL; }
void mdns_query_results_free(mdns_result_t *r) { (void)r; }

static int answered;
bool link_send_text(const char *json) { printf("%s\n", json); fflush(stdout); answered = 1; return true; }

int main(int argc, char **argv)
{
    if (argc < 5) { fprintf(stderr, "usage: cast-send IP PORT URL TYPE [DEVICE]\n"); return 2; }
    tv_ip = argv[1]; tv_port = (uint16_t)atoi(argv[2]); if (argc > 5) tv_id = argv[5];
    if (psa_crypto_init() != PSA_SUCCESS) { fprintf(stderr, "psa_crypto_init failed\n"); return 1; }   // done at boot on the box
    cJSON *m = cJSON_CreateObject();
    cJSON_AddStringToObject(m, "device", tv_id);
    cJSON_AddStringToObject(m, "url", argv[3]);
    cJSON_AddStringToObject(m, "type", argv[4]);
    cast_command("cast.show", "cli", m);
    cJSON_Delete(m);
    return answered ? 0 : 1;
}
