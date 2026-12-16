/* What the firmware's cast.c needs of main/box.h, on a computer: its answer goes to standard output (cli.c). */
#pragma once
#include <stdbool.h>
bool link_send_text(const char *json);
