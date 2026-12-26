#include "board_ui_pixel.h"
#include <stdio.h>
#include <stdarg.h>
#include <string.h>

lv_obj_t *px_box_r(lv_obj_t *p, int x, int y, int w, int h, int bg, int edge, int radius)
{
    lv_obj_t *o = lv_obj_create(p);
    lv_obj_remove_style_all(o);
    lv_obj_remove_flag(o, LV_OBJ_FLAG_SCROLLABLE | LV_OBJ_FLAG_CLICKABLE);
    lv_obj_set_pos(o, x, y);
    lv_obj_set_size(o, w, h);
    lv_obj_set_style_bg_color(o, lv_color_hex(bg), 0);
    lv_obj_set_style_bg_opa(o, LV_OPA_COVER, 0);
    if (radius > 0) {
        lv_obj_set_style_radius(o, radius, 0);
    }
    if (edge) {
        lv_obj_set_style_border_color(o, lv_color_hex(edge), 0);
        lv_obj_set_style_border_width(o, 1, 0);
    }
    return o;
}

lv_obj_t *px_box(lv_obj_t *p, int x, int y, int w, int h, int bg, int edge)
{
    return px_box_r(p, x, y, w, h, bg, edge, 0);
}

lv_obj_t *px_card(lv_obj_t *p, int x, int y, int w, int h, int bg, int edge)
{
    return px_box_r(p, x, y, w, h, bg, edge, 18);
}

lv_obj_t *px_label(lv_obj_t *p, int x, int y, int w, int h, int font, int color, bool center,
                   const char *fmt, ...)
{
    char buf[384];
    va_list args;
    va_start(args, fmt);
    vsnprintf(buf, sizeof buf, fmt, args);
    va_end(args);
    lv_obj_t *o = lv_label_create(p);
    lv_obj_remove_style_all(o);
    lv_obj_remove_flag(o, LV_OBJ_FLAG_CLICKABLE);
    lv_obj_set_pos(o, x, y);
    lv_obj_set_size(o, w, h);
    const lv_font_t *face = font == TITLE ? font_cn_title : font == MONO ? font_mono_term : font_cn_text;
    lv_obj_set_style_text_font(o, face ? face : LV_FONT_DEFAULT, 0);
    lv_obj_set_style_text_color(o, lv_color_hex(color), 0);
    lv_obj_set_style_text_align(o, center ? LV_TEXT_ALIGN_CENTER : LV_TEXT_ALIGN_LEFT, 0);
    lv_label_set_long_mode(o, LV_LABEL_LONG_MODE_DOTS);
    lv_label_set_text(o, buf);
    return o;
}

void px_link(lv_obj_t *p, px_view_t *v, int action)
{
    lv_obj_add_flag(p, LV_OBJ_FLAG_CLICKABLE);
    lv_obj_set_style_opa(p, LV_OPA_80, LV_STATE_PRESSED);
    lv_obj_add_event_cb(p, v->click, LV_EVENT_CLICKED, (void *)(intptr_t)action);
}

lv_obj_t *px_button(lv_obj_t *p, px_view_t *v, int action, int x, int y, int w, int h, int bg,
                    const char *title)
{
    int edge = bg == PX_ELEV ? PX_BORDER_HI : bg == PX_ACTIVE ? PX_BORDER_HI : bg;
    int fg = (bg == PX_ELEV || bg == PX_ACTIVE || bg == PX_CARD) ? PX_TEXT_1 : PX_BG;
    lv_obj_t *o = px_box_r(p, x, y, w, h, bg, edge, 12);
    px_link(o, v, action);
    px_label(o, 4, (h - 24) / 2, w - 8, 24, TEXT, fg, true, "%s", title);
    return o;
}

void px_mark(lv_obj_t *p, int x, int y, int s)
{
    int r = s > 4 ? 3 : 1;
    px_box_r(p, x + s, y + s, s * 2, s * 6, PX_TEXT_1, 0, r);
    px_box_r(p, x + s * 3, y + s * 2, s, s, PX_TEXT_1, 0, r);
    px_box_r(p, x + s * 4, y + s, s, s * 2, PX_TEXT_1, 0, r);
    px_box_r(p, x + s * 6, y + s, s, s * 2, PX_BRAND, 0, r);
}

void px_icon(lv_obj_t *p, int x, int y, int kind, int color)
{
    if (kind == 1) {
        for (int i = 0; i < 2; i++) {
            px_box_r(p, x + 2 + i * 8, y + 2, 4, 4, color, 0, 2);
            px_box_r(p, x + i * 8, y + 8, 7, 6, color, 0, 2);
        }
    } else if (kind == 2) {
        px_box_r(p, x + 4, y + 4, 8, 8, color, 0, 3);
        for (int i = 0; i < 2; i++) {
            px_box_r(p, x + 6, y + 14 * i, 4, 2, color, 0, 1);
            px_box_r(p, x + 14 * i, y + 6, 2, 4, color, 0, 1);
        }
    } else {
        for (int i = 0; i < 3; i++) {
            px_box_r(p, x + 2 + (i % 2) * 2, y + 4 + i * 2, 2, 2, color, 0, 1);
        }
        px_box_r(p, x + 8, y + 10, 6, 2, color, 0, 1);
    }
}

/* 待拍板左缘 4px 暖琥珀微光竖条（替代旧版斑马警戒线） */
void px_accent_bar(lv_obj_t *p, int h, int color)
{
    int bar_h = h > 36 ? h - 32 : h;
    px_box_r(p, 0, 16, 4, bar_h, color, 0, 2);
}

void px_track_beacon(px_view_t *v, lv_obj_t *beacon)
{
    if (v && beacon && v->beacon_count < FX_MAX_BEACONS) {
        v->beacons[v->beacon_count++] = beacon;
    }
}

void px_track_row_dots(px_view_t *v, lv_obj_t *dots)
{
    if (v && dots && v->row_dot_count < FX_MAX_ROW_DOTS) {
        v->row_dots[v->row_dot_count++] = dots;
    }
}

/* 点阵只保留一个 LVGL 对象，避免每格都分配样式和事件结构。 */
static void round_cell(lv_event_t *e, int x, int y, int w, int h, int color, int radius)
{
    lv_area_t a;
    lv_obj_get_coords(lv_event_get_target_obj(e), &a);
    a.x1 += x;
    a.y1 += y;
    a.x2 = a.x1 + w - 1;
    a.y2 = a.y1 + h - 1;
    lv_draw_rect_dsc_t d;
    lv_draw_rect_dsc_init(&d);
    d.bg_color = lv_color_hex(color);
    d.bg_opa = LV_OPA_COVER;
    d.radius = radius;
    lv_draw_rect(lv_event_get_layer(e), &d, &a);
}

/* 圆角灯珠矩阵时钟：暖白点亮灯珠 + 朱砂橘呼吸冒号 */
static void clock_draw(lv_event_t *e)
{
    static const uint8_t digits[][7] = {
        {14, 17, 19, 21, 25, 17, 14}, {4, 12, 4, 4, 4, 4, 14},  {14, 17, 1, 2, 4, 8, 31},
        {30, 1, 1, 14, 1, 1, 30},     {2, 6, 10, 18, 31, 2, 2}, {31, 16, 16, 30, 1, 1, 30},
        {14, 16, 16, 30, 17, 17, 14}, {31, 1, 2, 4, 8, 8, 8},   {14, 17, 17, 14, 17, 17, 14},
        {14, 17, 17, 15, 1, 1, 14},   {0, 0, 0, 31, 0, 0, 0},
    };
    const char *t = lv_event_get_user_data(e);
    for (int i = 0; i < 4; i++) {
        char c = t[i + (i >= 2)];
        int n = c >= '0' && c <= '9' ? c - '0' : 10;
        for (int y = 0; y < 7; y++) {
            for (int x = 0; x < 5; x++) {
                round_cell(e, 74 * i + (i >= 2 ? 26 : 0) + 13 * x, 13 * y, 10, 10,
                           (digits[n][y] & (16 >> x)) ? PX_TEXT_1 : 0x222630, 3);
            }
        }
    }
    int colon_color = (lv_tick_get() / 500) % 2 ? PX_BRAND : 0x3A2520;
    for (int y = 2; y <= 4; y += 2) {
        round_cell(e, 150, y * 13, 10, 10, colon_color, 4);
    }
}

lv_obj_t *px_clock(lv_obj_t *p, const char *time)
{
    lv_obj_t *o = px_box_r(p, 183, 38, 310, 88, PX_CARD, 0, 0);
    lv_obj_add_event_cb(o, clock_draw, LV_EVENT_DRAW_MAIN, (void *)(strlen(time) >= 5 ? time : "--:--"));
    return o;
}

/* 12 小时圆角电平柱（每节圆角 3px，顶部峰值亮朱砂灯帽） */
static void vu_draw(lv_event_t *e)
{
    const int *a = lv_event_get_user_data(e);
    int peak = 0;
    for (int i = 0; i < 12; i++) {
        if (a[i] > peak) {
            peak = a[i];
        }
    }
    for (int i = 0; i < 12; i++) {
        int level = peak ? ((int64_t)a[i] * 12 + peak - 1) / peak : 0;
        for (int j = 0; j < 12; j++) {
            int color = j >= level ? PX_ELEV
                        : j >= 10  ? PX_BRAND
                        : j >= 7   ? PX_AMBER
                                   : PX_CYAN;
            round_cell(e, 53 * i, 14 * (11 - j), 34, 10, color, 3);
        }
    }
}

void px_vu(lv_obj_t *p, const int *hours)
{
    lv_obj_add_event_cb(px_box_r(p, 28, 72, 617, 164, PX_CARD, 0, 0), vu_draw, LV_EVENT_DRAW_MAIN,
                        (void *)hours);
}
