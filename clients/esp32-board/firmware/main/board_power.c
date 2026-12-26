/**
 * rCodex 看板屏幕电源管理
 *
 * 零漏光软待机：音频硬件静音 + 全屏防穿透待机幕布 + 背光归零 + 暂停轮询/重绘 + C6 WiFi 轻休眠。
 * 待机状态仅存 RAM，断电重插始终正常开机；配网/绑定页面（pinned）受守卫保护不自动息屏。
 */

#include "board_power.h"
#include "board_gateway_client.h"
#include "board_ui.h"
#include "audio.h"
#include "wifi_comm.h"
#include "bsp/esp32_p4_wifi6_touch_lcd_4b.h"
#include "driver/gpio.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include <stddef.h>

static const char *TAG = "board_power";

#define BOARD_POWER_POLL_MS       1000
#define BOARD_POWER_DIM_SEC       30
#define BOARD_POWER_DIM_MIN_PCT   12
#define BOARD_BUTTON_GPIO         GPIO_NUM_0
#define BOARD_BUTTON_POLL_MS      30
#define BOARD_BUTTON_MIN_PRESS_MS 50
#define BOARD_BUTTON_MAX_PRESS_MS 1200

static SemaphoreHandle_t s_lock = NULL;
static volatile board_power_level_t s_level = BOARD_POWER_ACTIVE;
static uint8_t s_brightness = 80;
static uint32_t s_screen_off_sec = 300;
static int64_t s_last_activity_us = 0;
static bool s_forced_off = false;
static esp_timer_handle_t s_poll_timer = NULL;
static bool s_button_started = false;

static uint8_t dim_brightness_pct(uint8_t active_pct)
{
    uint8_t dim_pct = (uint8_t)(active_pct / 3);
    return (dim_pct < BOARD_POWER_DIM_MIN_PCT) ? BOARD_POWER_DIM_MIN_PCT : dim_pct;
}

static void apply_backlight(uint8_t pct)
{
    esp_err_t err = bsp_display_brightness_set(pct);
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "设置背光失败: %s pct=%u", esp_err_to_name(err), pct);
    }
}

static bool lock_take(void)
{
    return !s_lock || xSemaphoreTake(s_lock, portMAX_DELAY) == pdTRUE;
}

static void lock_give(void)
{
    if (s_lock) {
        xSemaphoreGive(s_lock);
    }
}

static void apply_level_locked(board_power_level_t level, bool force)
{
    board_power_level_t prev = s_level;
    if (!force && prev == level) {
        return;
    }

    bool entering_off = (prev != BOARD_POWER_SCREEN_OFF && level == BOARD_POWER_SCREEN_OFF) ||
                        (force && level == BOARD_POWER_SCREEN_OFF);
    bool waking = prev == BOARD_POWER_SCREEN_OFF && level != BOARD_POWER_SCREEN_OFF;

    if (entering_off) {
        audio_set_standby_silenced(true);
        board_ui_on_standby_changed(true);
        apply_backlight(0);
        wifi_comm_set_low_power(true);
    } else if (level == BOARD_POWER_DIM) {
        apply_backlight(dim_brightness_pct(s_brightness));
    } else {
        apply_backlight(s_brightness);
    }

    s_level = level;

    if (waking) {
        audio_set_standby_silenced(false);
        wifi_comm_set_low_power(false);
        board_ui_on_standby_changed(false);
        /* 物理按键与触控共用唤醒路径，立即触发一次 Gateway 刷新。 */
        board_gateway_client_request_refresh();
    }
}

static void power_poll_cb(void *arg)
{
    int64_t now_us = esp_timer_get_time();
    uint32_t idle_sec = 0;

    (void)arg;
    if (board_ui_is_pinned()) {
        return;
    }
    if (!lock_take()) {
        return;
    }
    if (s_forced_off || s_screen_off_sec == 0) {
        lock_give();
        return;
    }
    if (s_last_activity_us > 0 && now_us > s_last_activity_us) {
        idle_sec = (uint32_t)((now_us - s_last_activity_us) / 1000000);
    }

    if (idle_sec >= s_screen_off_sec) {
        apply_level_locked(BOARD_POWER_SCREEN_OFF, false);
    } else if (idle_sec >= BOARD_POWER_DIM_SEC) {
        apply_level_locked(BOARD_POWER_DIM, false);
    } else {
        apply_level_locked(BOARD_POWER_ACTIVE, false);
    }
    lock_give();
}

static void button_task(void *arg)
{
    bool pressed = false;
    int64_t press_started_us = 0;

    (void)arg;
    while (true) {
        bool now_pressed = gpio_get_level(BOARD_BUTTON_GPIO) == 0;
        int64_t now_us = esp_timer_get_time();

        if (now_pressed && !pressed) {
            pressed = true;
            press_started_us = now_us;
        } else if (!now_pressed && pressed) {
            uint32_t held_ms = (uint32_t)((now_us - press_started_us) / 1000);
            pressed = false;
            if (held_ms >= BOARD_BUTTON_MIN_PRESS_MS && held_ms <= BOARD_BUTTON_MAX_PRESS_MS) {
                board_power_toggle_screen();
            }
        }

        vTaskDelay(pdMS_TO_TICKS(BOARD_BUTTON_POLL_MS));
    }
}

esp_err_t board_power_init(void)
{
    esp_timer_create_args_t timer_args = {
        .callback = power_poll_cb,
        .name = "board_power",
    };
    gpio_config_t button_cfg = {
        .pin_bit_mask = 1ULL << BOARD_BUTTON_GPIO,
        .mode = GPIO_MODE_INPUT,
        .pull_up_en = GPIO_PULLUP_ENABLE,
        .pull_down_en = GPIO_PULLDOWN_DISABLE,
        .intr_type = GPIO_INTR_DISABLE,
    };

    if (!s_lock) {
        s_lock = xSemaphoreCreateMutex();
        if (!s_lock) {
            return ESP_ERR_NO_MEM;
        }
    }

    if (lock_take()) {
        s_forced_off = false;
        s_last_activity_us = esp_timer_get_time();
        apply_level_locked(BOARD_POWER_ACTIVE, true);
        lock_give();
    }

    if (!s_poll_timer) {
        ESP_ERROR_CHECK(esp_timer_create(&timer_args, &s_poll_timer));
        ESP_ERROR_CHECK(esp_timer_start_periodic(s_poll_timer, BOARD_POWER_POLL_MS * 1000));
    }

    ESP_ERROR_CHECK(gpio_config(&button_cfg));
    if (!s_button_started) {
        BaseType_t ok = xTaskCreatePinnedToCore(button_task, "board_button", 2048, NULL, 3, NULL, 1);
        if (ok != pdPASS) {
            ESP_LOGW(TAG, "物理按键任务创建失败");
        } else {
            s_button_started = true;
        }
    }

    ESP_LOGI(TAG, "屏幕电源管理已启用: brightness=%u off=%lus button=GPIO%d",
             s_brightness, (unsigned long)s_screen_off_sec, (int)BOARD_BUTTON_GPIO);
    return ESP_OK;
}

void board_power_activity(void)
{
    if (!lock_take()) {
        return;
    }
    s_forced_off = false;
    s_last_activity_us = esp_timer_get_time();
    apply_level_locked(BOARD_POWER_ACTIVE, false);
    lock_give();
}

void board_power_enter_standby(void)
{
    if (board_ui_is_pinned()) {
        return;
    }
    if (!lock_take()) {
        return;
    }
    s_forced_off = true;
    apply_level_locked(BOARD_POWER_SCREEN_OFF, true);
    lock_give();
    ESP_LOGI(TAG, "进入待机模式");
}

void board_power_wake(void)
{
    board_power_activity();
}

bool board_power_is_standby(void)
{
    return s_level == BOARD_POWER_SCREEN_OFF;
}

bool board_power_consume_wake(void)
{
    bool was_off = false;
    if (!lock_take()) {
        return false;
    }
    was_off = s_forced_off || s_level != BOARD_POWER_ACTIVE;
    s_forced_off = false;
    s_last_activity_us = esp_timer_get_time();
    apply_level_locked(BOARD_POWER_ACTIVE, false);
    lock_give();
    return was_off;
}

void board_power_toggle_screen(void)
{
    if (board_power_is_standby()) {
        board_power_wake();
        audio_play(AUDIO_CONNECTED);
        ESP_LOGI(TAG, "物理按键唤醒屏幕");
        return;
    }

    if (board_ui_is_pinned()) {
        return;
    }
    board_power_enter_standby();
    ESP_LOGI(TAG, "物理按键进入待机");
}

void board_power_set_brightness(uint8_t pct)
{
    if (pct > 100) {
        pct = 100;
    }
    if (pct < 10) {
        pct = 10;
    }

    if (!lock_take()) {
        return;
    }
    s_brightness = pct;
    if (!s_forced_off && s_level != BOARD_POWER_SCREEN_OFF) {
        apply_level_locked(s_level, true);
    }
    lock_give();
    ESP_LOGI(TAG, "屏幕亮度=%u%%", s_brightness);
}

void board_power_set_screen_off_sec(uint32_t sec)
{
    if (!lock_take()) {
        return;
    }
    s_screen_off_sec = sec;
    s_last_activity_us = esp_timer_get_time();
    if (sec == 0 && !s_forced_off) {
        apply_level_locked(BOARD_POWER_ACTIVE, true);
    }
    lock_give();
    ESP_LOGI(TAG, "自动息屏=%lus", (unsigned long)s_screen_off_sec);
}

board_power_level_t board_power_get_level(void)
{
    return s_level;
}
