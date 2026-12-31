#pragma once
#include "board_ui.h"
#include "board_ui_fx.h"
#include "font_loader.h"

/* Warm Obsidian Instrument（暖炭精密仪表）色板 Token */
enum {
    PX_BG = 0x0B0C0F,
    PX_CARD = 0x15171C,
    PX_ELEV = 0x1E2129,
    PX_ACTIVE = 0x282C36,
    PX_SHADOW = 0x06070A,
    PX_BORDER = 0x262A34,
    PX_BORDER_HI = 0x2F3441,
    PX_BEVEL_HI = 0x3A4050,
    PX_CORNER = 0x566076,
    PX_DIVIDER = 0x1C1F26,
    PX_TEXT_1 = 0xF4F5F7,
    PX_TEXT_2 = 0x9CA3B2,
    PX_TEXT_3 = 0x646B7A,
    PX_BRAND = 0xF06440,
    PX_GREEN = 0x34D399,
    PX_GREEN_BG = 0x10221C,
    PX_AMBER = 0xFBBF24,
    PX_AMBER_BG = 0x241C0E,
    PX_RED = 0xF87171,
    PX_RED_BG = 0x261216,
    PX_CYAN = 0x38BDF8,
    PX_CYAN_BG = 0x102029
};

enum {
    HOME,
    AGENTS,
    USAGE,
    SETTINGS,
    FILTER = 10,
    WIFI = 20,
    GATEWAY,
    REPAIR,
    CANCEL,
    ACCEPT,
    BACK,
    MUTE_TOGGLE,
    STANDBY,
    SLEEP = 100,
    BRIGHT = 2000
};

enum { TEXT, TITLE, MONO };

typedef struct {
    const board_ui_snapshot_t *data;
    int page, filter;
    lv_obj_t *clock;
    lv_obj_t *scan_bar;
    lv_obj_t *edge_top;
    lv_obj_t *edge_bot;
    lv_obj_t *eq_bars;
    lv_obj_t *beacons[FX_MAX_BEACONS];
    int beacon_count;
    lv_obj_t *row_dots[FX_MAX_ROW_DOTS];
    int row_dot_count;
    bool has_running_fx;
    lv_event_cb_t click;
} px_view_t;

lv_obj_t *px_box(lv_obj_t *p, int x, int y, int w, int h, int bg, int edge);
lv_obj_t *px_box_r(lv_obj_t *p, int x, int y, int w, int h, int bg, int edge, int radius);
lv_obj_t *px_card(lv_obj_t *p, int x, int y, int w, int h, int bg, int edge);
lv_obj_t *px_label(lv_obj_t *p, int x, int y, int w, int h, int font, int color, bool center,
                   const char *fmt, ...) __attribute__((format(printf, 9, 10)));
void px_link(lv_obj_t *p, px_view_t *v, int action);
lv_obj_t *px_button(lv_obj_t *p, px_view_t *v, int action, int x, int y, int w, int h, int bg,
                    const char *title);
void px_mark(lv_obj_t *p, int x, int y, int scale);
void px_icon(lv_obj_t *p, int x, int y, int kind, int color);
void px_accent_bar(lv_obj_t *p, int h, int color);
void px_corners(lv_obj_t *p, int w, int h, int len, int color);
void px_bevel(lv_obj_t *p, int w, int h);
void px_track_beacon(px_view_t *v, lv_obj_t *beacon);
void px_track_row_dots(px_view_t *v, lv_obj_t *dots);
lv_obj_t *px_clock(lv_obj_t *p, const char *time);
void px_vu(lv_obj_t *p, const int *hours);
void px_pages(lv_obj_t *root, px_view_t *v);
