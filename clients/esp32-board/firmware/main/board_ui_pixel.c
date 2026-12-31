#include "board_ui_pixel.h"
#include <stdio.h>
#include <stdarg.h>
#include <string.h>

/* 全面硬朗直角基础盒子（忽略圆角参数，保持统一 0 圆角工业仪表语言） */
lv_obj_t *px_box_r(lv_obj_t *p, int x, int y, int w, int h, int bg, int edge, int radius)
{
    (void)radius;
    lv_obj_t *o = lv_obj_create(p);
    lv_obj_remove_style_all(o);
    lv_obj_remove_flag(o, LV_OBJ_FLAG_SCROLLABLE | LV_OBJ_FLAG_CLICKABLE);
    lv_obj_set_pos(o, x, y);
    lv_obj_set_size(o, w, h);
    lv_obj_set_style_bg_color(o, lv_color_hex(bg), 0);
    lv_obj_set_style_bg_opa(o, LV_OPA_COVER, 0);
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

/* 顶缘 1px 金属削切高光 + 底缘 1px 暗影，赋予直角面板精致立体边缘 */
void px_bevel(lv_obj_t *p, int w, int h)
{
    if (w > 4 && h > 4) {
        lv_obj_t *top = px_box(p, 1, 1, w - 2, 1, PX_BEVEL_HI, 0);
        lv_obj_set_style_bg_opa(top, LV_OPA_50, 0);
        lv_obj_t *bot = px_box(p, 1, h - 2, w - 2, 1, PX_SHADOW, 0);
        lv_obj_set_style_bg_opa(bot, LV_OPA_70, 0);
    }
}

/* 四角 L 型精密取景角标（2px 粗，极客硬件仪表边缘效果） */
void px_corners(lv_obj_t *p, int w, int h, int len, int color)
{
    if (len < 3 || w < len * 2 + 2 || h < len * 2 + 2) {
        return;
    }
    /* 左上 */
    px_box(p, 0, 0, len, 2, color, 0);
    px_box(p, 0, 0, 2, len, color, 0);
    /* 右上 */
    px_box(p, w - len, 0, len, 2, color, 0);
    px_box(p, w - 2, 0, 2, len, color, 0);
    /* 左下 */
    px_box(p, 0, h - 2, len, 2, color, 0);
    px_box(p, 0, h - len, 2, len, color, 0);
    /* 右下 */
    px_box(p, w - len, h - 2, len, 2, color, 0);
    px_box(p, w - 2, h - len, 2, len, color, 0);
}

/* 精密直角仪表卡片：1px 外框 + 顶底削切高光边 + 四角 L 型精密角标 */
lv_obj_t *px_card(lv_obj_t *p, int x, int y, int w, int h, int bg, int edge)
{
    lv_obj_t *o = px_box(p, x, y, w, h, bg, edge);
    px_bevel(o, w, h);
    int corner_col = (edge == PX_BORDER || edge == PX_BORDER_HI || edge == 0) ? PX_CORNER : edge;
    px_corners(o, w, h, (w >= 400 && h >= 120) ? 10 : 7, corner_col);
    return o;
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
    bool dark = (bg == PX_ELEV || bg == PX_ACTIVE || bg == PX_CARD);
    int edge = dark ? PX_BORDER_HI : bg;
    int fg = dark ? PX_TEXT_1 : PX_BG;
    lv_obj_t *o = px_box(p, x, y, w, h, bg, edge);
    if (dark) {
        px_bevel(o, w, h);
        px_corners(o, w, h, 5, PX_CORNER);
    } else {
        px_corners(o, w, h, 6, PX_TEXT_1);
    }
    px_link(o, v, action);
    px_label(o, 4, (h - 24) / 2, w - 8, 24, TEXT, fg, true, "%s", title);
    return o;
}

void px_mark(lv_obj_t *p, int x, int y, int s)
{
    px_box(p, x + s, y + s, s * 2, s * 6, PX_TEXT_1, 0);
    px_box(p, x + s * 3, y + s * 2, s, s, PX_TEXT_1, 0);
    px_box(p, x + s * 4, y + s, s, s * 2, PX_TEXT_1, 0);
    px_box(p, x + s * 6, y + s, s, s * 2, PX_BRAND, 0);
}

void px_icon(lv_obj_t *p, int x, int y, int kind, int color)
{
    if (kind == 1) {
        for (int i = 0; i < 2; i++) {
            px_box(p, x + 2 + i * 8, y + 2, 4, 4, color, 0);
            px_box(p, x + i * 8, y + 8, 7, 6, color, 0);
        }
    } else if (kind == 2) {
        px_box(p, x + 4, y + 4, 8, 8, color, 0);
        for (int i = 0; i < 2; i++) {
            px_box(p, x + 6, y + 14 * i, 4, 2, color, 0);
            px_box(p, x + 14 * i, y + 6, 2, 4, color, 0);
        }
    } else {
        for (int i = 0; i < 3; i++) {
            px_box(p, x + 2 + (i % 2) * 2, y + 4 + i * 2, 2, 2, color, 0);
        }
        px_box(p, x + 8, y + 10, 6, 2, color, 0);
    }
}

/* 待拍板左缘 4px 硬朗暖琥珀竖条 */
void px_accent_bar(lv_obj_t *p, int h, int color)
{
    int bar_h = h > 28 ? h - 24 : h;
    px_box(p, 0, 12, 4, bar_h, color, 0);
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

/* 硬朗直角点阵方块辅助绘制 */
static void rect_cell(lv_event_t *e, int x, int y, int w, int h, int color)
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
    d.radius = 0;
    lv_draw_rect(lv_event_get_layer(e), &d, &a);
}

/* 硬朗直角灯珠矩阵时钟：暖白点亮灯珠 + 朱砂橘呼吸冒号 */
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
                rect_cell(e, 74 * i + (i >= 2 ? 26 : 0) + 13 * x, 13 * y, 10, 10,
                          (digits[n][y] & (16 >> x)) ? PX_TEXT_1 : 0x222630);
            }
        }
    }
    int colon_color = (lv_tick_get() / 500) % 2 ? PX_BRAND : 0x3A2520;
    for (int y = 2; y <= 4; y += 2) {
        rect_cell(e, 150, y * 13, 10, 10, colon_color);
    }
}

lv_obj_t *px_clock(lv_obj_t *p, const char *time)
{
    lv_obj_t *o = px_box(p, 183, 38, 310, 88, PX_CARD, 0);
    lv_obj_add_event_cb(o, clock_draw, LV_EVENT_DRAW_MAIN, (void *)(strlen(time) >= 5 ? time : "--:--"));
    return o;
}

/* 12 小时硬朗直角电平柱（顶部峰值亮朱砂灯帽） */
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
            rect_cell(e, 53 * i, 14 * (11 - j), 34, 10, color);
        }
    }
}

void px_vu(lv_obj_t *p, const int *hours)
{
    lv_obj_add_event_cb(px_box(p, 28, 72, 617, 164, PX_CARD, 0), vu_draw, LV_EVENT_DRAW_MAIN,
                        (void *)hours);
}
