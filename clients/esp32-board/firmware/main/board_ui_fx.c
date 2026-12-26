/**
 * rCodex ESP32 小看板动效与几何图标实现
 */

#include "board_ui_fx.h"

/* 64 点整数正弦查找表，映射 [0, 2π) -> [0, 255] */
static const uint8_t SIN_LUT[64] = {
    128, 140, 152, 165, 176, 188, 198, 208,
    218, 226, 234, 240, 245, 250, 253, 254,
    255, 254, 253, 250, 245, 240, 234, 226,
    218, 208, 198, 188, 176, 165, 152, 140,
    128, 115, 103,  90,  79,  67,  57,  47,
     37,  29,  21,  15,  10,   5,   2,   1,
      0,   1,   2,   5,  10,  15,  21,  29,
     37,  47,  57,  67,  79,  90, 103, 115,
};

uint8_t fx_sin_lut(uint8_t phase)
{
    return SIN_LUT[phase & 63u];
}

static lv_obj_t *fx_canvas(lv_obj_t *parent, int x, int y, int w, int h)
{
    lv_obj_t *o = lv_obj_create(parent);
    lv_obj_remove_style_all(o);
    lv_obj_remove_flag(o, LV_OBJ_FLAG_SCROLLABLE | LV_OBJ_FLAG_CLICKABLE);
    lv_obj_set_pos(o, x, y);
    lv_obj_set_size(o, w, h);
    lv_obj_set_style_bg_opa(o, LV_OPA_TRANSP, 0);
    return o;
}

static void draw_round_rect(lv_event_t *e, int x, int y, int w, int h,
                            int color, lv_opa_t opa, int radius)
{
    if (w <= 0 || h <= 0 || opa == LV_OPA_TRANSP) {
        return;
    }
    lv_area_t a;
    lv_obj_get_coords(lv_event_get_target_obj(e), &a);
    a.x1 += x;
    a.y1 += y;
    a.x2 = a.x1 + w - 1;
    a.y2 = a.y1 + h - 1;
    lv_draw_rect_dsc_t d;
    lv_draw_rect_dsc_init(&d);
    d.bg_color = lv_color_hex(color);
    d.bg_opa = opa;
    d.radius = radius;
    lv_draw_rect(lv_event_get_layer(e), &d, &a);
}

/* 1. Hero 底部流光扫描能量条（2.2s 周期，三段柔光从左向右扫过） */
static void scan_bar_draw(lv_event_t *e)
{
    lv_obj_t *obj = lv_event_get_target_obj(e);
    int color = (int)(intptr_t)lv_event_get_user_data(e);
    int w = lv_obj_get_width(obj);
    int h = lv_obj_get_height(obj);
    int r = h / 2;

    draw_round_rect(e, 0, 0, w, h, 0x1E2524, LV_OPA_COVER, r);

    const int glow_w = 150;
    uint32_t t = lv_tick_get() % 2200u;
    int pos = (int)((t * (uint32_t)(w + glow_w)) / 2200u) - glow_w;

    /* 三段柔光：左羽化 40px (30%) -> 核心 70px (100%) -> 右羽化 40px (30%) */
    const int seg_x[3] = {pos, pos + 40, pos + 110};
    const int seg_w[3] = {42, 72, 40};
    const lv_opa_t seg_opa[3] = {LV_OPA_30, LV_OPA_COVER, LV_OPA_30};
    for (int i = 0; i < 3; i++) {
        int sx = seg_x[i] < 0 ? 0 : seg_x[i];
        int ex = seg_x[i] + seg_w[i];
        if (ex > w) {
            ex = w;
        }
        if (ex > sx) {
            draw_round_rect(e, sx, 0, ex - sx, h, color, seg_opa[i], r);
        }
    }
}

lv_obj_t *fx_scan_bar(lv_obj_t *parent, int x, int y, int w, int h, int color)
{
    lv_obj_t *o = fx_canvas(parent, x, y, w, h);
    lv_obj_add_event_cb(o, scan_bar_draw, LV_EVENT_DRAW_MAIN, (void *)(intptr_t)color);
    return o;
}

/* 2. Hero 右上 7 柱实时频谱（5px 宽、5px 间距、圆角 3px） */
static void eq_bars_draw(lv_event_t *e)
{
    lv_obj_t *obj = lv_event_get_target_obj(e);
    uintptr_t packed = (uintptr_t)lv_event_get_user_data(e);
    int color = (int)(packed & 0xFFFFFFu);
    int intensity = (int)((packed >> 24) & 0xFFu);
    int h = lv_obj_get_height(obj);
    uint8_t base = (uint8_t)((lv_tick_get() / 45u) & 63u);

    static const uint8_t PHASE_OFF[7] = {0, 11, 23, 35, 47, 55, 17};
    static const uint8_t SPEED_MUL[7] = {1, 2, 1, 2, 1, 2, 1};
    int max_amp = h - 8;
    if (intensity < 2) {
        max_amp = (max_amp * 75) / 100;
    }

    for (int i = 0; i < 7; i++) {
        uint8_t p = (uint8_t)(base * SPEED_MUL[i] + PHASE_OFF[i]);
        int bh = 6 + ((int)fx_sin_lut(p) * max_amp) / 255;
        if (bh > h) {
            bh = h;
        }
        lv_opa_t opa = (bh > (h * 2) / 3) ? LV_OPA_COVER : LV_OPA_80;
        draw_round_rect(e, i * 10, h - bh, 5, bh, color, opa, 3);
    }
}

lv_obj_t *fx_eq_bars(lv_obj_t *parent, int x, int y, int w, int h, int color, int intensity)
{
    if (intensity < 1) {
        intensity = 1;
    } else if (intensity > 10) {
        intensity = 10;
    }
    uintptr_t packed = ((uintptr_t)(color & 0xFFFFFF)) | ((uintptr_t)(intensity & 0xFF) << 24);
    lv_obj_t *o = fx_canvas(parent, x, y, w, h);
    lv_obj_add_event_cb(o, eq_bars_draw, LV_EVENT_DRAW_MAIN, (void *)packed);
    return o;
}

/* 3. 正弦双圈呼吸灯（18x18，内核 8px 常亮，外圈 18px 按 1.8s 正弦呼吸） */
static void beacon_draw(lv_event_t *e)
{
    uintptr_t packed = (uintptr_t)lv_event_get_user_data(e);
    int color = (int)(packed & 0xFFFFFFu);
    bool animate = ((packed >> 24) & 1u) != 0;
    lv_opa_t halo_opa = LV_OPA_20;

    if (animate) {
        uint8_t phase = (uint8_t)(((lv_tick_get() % 1800u) * 64u) / 1800u);
        uint8_t s = fx_sin_lut(phase);
        /* 映射 0..255 -> LV_OPA_10 (25) .. LV_OPA_50 (127) */
        halo_opa = (lv_opa_t)(25 + ((int)s * 102) / 255);
    }
    draw_round_rect(e, 0, 0, 18, 18, color, halo_opa, 9);
    draw_round_rect(e, 5, 5, 8, 8, color, LV_OPA_COVER, 4);
}

lv_obj_t *fx_beacon(lv_obj_t *parent, int x, int y, int color, bool animate)
{
    uintptr_t packed = ((uintptr_t)(color & 0xFFFFFF)) | ((uintptr_t)(animate ? 1u : 0u) << 24);
    lv_obj_t *o = fx_canvas(parent, x, y, 18, 18);
    lv_obj_add_event_cb(o, beacon_draw, LV_EVENT_DRAW_MAIN, (void *)packed);
    return o;
}

/* 4. 行内 3 点接力律动指示器（22x8，每颗 4x4 圆点依次点亮） */
static void row_dots_draw(lv_event_t *e)
{
    int color = (int)(intptr_t)lv_event_get_user_data(e);
    uint8_t base = (uint8_t)(((lv_tick_get() % 1200u) * 64u) / 1200u);

    for (int i = 0; i < 3; i++) {
        uint8_t s = fx_sin_lut((uint8_t)(base - i * 16u));
        lv_opa_t opa = (lv_opa_t)(55 + ((int)s * 200) / 255);
        draw_round_rect(e, i * 8, 2, 4, 4, color, opa, 2);
    }
}

lv_obj_t *fx_row_dots(lv_obj_t *parent, int x, int y, int color)
{
    lv_obj_t *o = fx_canvas(parent, x, y, 22, 8);
    lv_obj_add_event_cb(o, row_dots_draw, LV_EVENT_DRAW_MAIN, (void *)(intptr_t)color);
    return o;
}

/* 几何图标：顶栏/设置页有声喇叭与静音斜杠喇叭（22x20） */
static void speaker_icon_draw(lv_event_t *e)
{
    uintptr_t packed = (uintptr_t)lv_event_get_user_data(e);
    int color = (int)(packed & 0xFFFFFFu);
    bool muted = ((packed >> 24) & 1u) != 0;

    /* 扬声器主体 */
    draw_round_rect(e, 1, 7, 4, 6, color, LV_OPA_COVER, 1);
    draw_round_rect(e, 5, 5, 3, 10, color, LV_OPA_COVER, 1);
    draw_round_rect(e, 8, 3, 3, 14, color, LV_OPA_COVER, 1);

    if (muted) {
        /* 静音叉号 */
        for (int i = 0; i < 6; i++) {
            draw_round_rect(e, 14 + i, 6 + i, 2, 2, color, LV_OPA_COVER, 1);
            draw_round_rect(e, 19 - i, 6 + i, 2, 2, color, LV_OPA_COVER, 1);
        }
    } else {
        /* 两道声波 */
        draw_round_rect(e, 14, 6, 2, 8, color, LV_OPA_80, 1);
        draw_round_rect(e, 18, 4, 2, 12, color, LV_OPA_50, 1);
    }
}

lv_obj_t *fx_icon_speaker(lv_obj_t *parent, int x, int y, int color, bool muted)
{
    uintptr_t packed = ((uintptr_t)(color & 0xFFFFFF)) | ((uintptr_t)(muted ? 1u : 0u) << 24);
    lv_obj_t *o = fx_canvas(parent, x, y, 22, 20);
    lv_obj_add_event_cb(o, speaker_icon_draw, LV_EVENT_DRAW_MAIN, (void *)packed);
    return o;
}

/* 几何图标：待机休眠图标（20x20，半月+微星） */
static void standby_icon_draw(lv_event_t *e)
{
    int color = (int)(intptr_t)lv_event_get_user_data(e);
    /* 外环底座 + 顶柱电源符号 */
    draw_round_rect(e, 3, 5, 2, 10, color, LV_OPA_COVER, 1);
    draw_round_rect(e, 15, 5, 2, 10, color, LV_OPA_COVER, 1);
    draw_round_rect(e, 4, 14, 12, 2, color, LV_OPA_COVER, 1);
    draw_round_rect(e, 9, 2, 2, 8, color, LV_OPA_COVER, 1);
}

lv_obj_t *fx_icon_standby(lv_obj_t *parent, int x, int y, int color)
{
    lv_obj_t *o = fx_canvas(parent, x, y, 20, 20);
    lv_obj_add_event_cb(o, standby_icon_draw, LV_EVENT_DRAW_MAIN, (void *)(intptr_t)color);
    return o;
}

/* 几何图标：悬浮胶囊 Dock 4 枚 18x18 线性图标 */
static void dock_icon_draw(lv_event_t *e)
{
    uintptr_t packed = (uintptr_t)lv_event_get_user_data(e);
    int color = (int)(packed & 0xFFFFFFu);
    int tab = (int)((packed >> 24) & 0x0Fu);

    if (tab == 0) {
        /* 总览：四宫格仪表 */
        draw_round_rect(e, 1, 1, 7, 7, color, LV_OPA_COVER, 2);
        draw_round_rect(e, 10, 1, 7, 7, color, LV_OPA_70, 2);
        draw_round_rect(e, 1, 10, 7, 7, color, LV_OPA_70, 2);
        draw_round_rect(e, 10, 10, 7, 7, color, LV_OPA_COVER, 2);
    } else if (tab == 1) {
        /* 智能体：协作双节点 */
        draw_round_rect(e, 3, 2, 5, 5, color, LV_OPA_COVER, 3);
        draw_round_rect(e, 1, 9, 9, 7, color, LV_OPA_COVER, 3);
        draw_round_rect(e, 11, 3, 4, 4, color, LV_OPA_70, 2);
        draw_round_rect(e, 11, 9, 6, 6, color, LV_OPA_70, 2);
    } else if (tab == 2) {
        /* 用量：三阶柱状图 */
        draw_round_rect(e, 2, 10, 4, 7, color, LV_OPA_70, 2);
        draw_round_rect(e, 7, 6, 4, 11, color, LV_OPA_80, 2);
        draw_round_rect(e, 12, 2, 4, 15, color, LV_OPA_COVER, 2);
    } else {
        /* 设置：三条调节滑块 */
        draw_round_rect(e, 1, 3, 16, 2, color, LV_OPA_60, 1);
        draw_round_rect(e, 5, 1, 4, 6, color, LV_OPA_COVER, 2);
        draw_round_rect(e, 1, 9, 16, 2, color, LV_OPA_60, 1);
        draw_round_rect(e, 11, 7, 4, 6, color, LV_OPA_COVER, 2);
        draw_round_rect(e, 1, 15, 16, 2, color, LV_OPA_60, 1);
        draw_round_rect(e, 7, 13, 4, 5, color, LV_OPA_COVER, 2);
    }
}

lv_obj_t *fx_icon_dock(lv_obj_t *parent, int x, int y, int tab, int color)
{
    uintptr_t packed = ((uintptr_t)(color & 0xFFFFFF)) | ((uintptr_t)(tab & 0x0F) << 24);
    lv_obj_t *o = fx_canvas(parent, x, y, 18, 18);
    lv_obj_add_event_cb(o, dock_icon_draw, LV_EVENT_DRAW_MAIN, (void *)packed);
    return o;
}
