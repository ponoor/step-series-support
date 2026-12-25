// Mechaduino v0.2 as a plain magnetic encoder for the motor bench.
//
// Reads the AS5047D at a fixed rate from a timer interrupt and streams the samples over
// USB CDC. The motor driver (A4954) is never used: all of its inputs are held low.
//
// Pins: Mechaduino v0.2 schematic (jcchurch13/Mechaduino-Hardware, Mechaduino02.sch,
// commit b23312f) and Parameters.h of jcchurch13/Mechaduino-Firmware (commit ca2835c).
// AS5047D: datasheet v1-07 (2016-Apr-27).

#include <Arduino.h>
#include <SPI.h>
#include <stdarg.h>

#include "record.h"

constexpr char FW_NAME[] = "motor-bench-encoder";
constexpr char FW_VERSION[] = "1.0.0";

// A4954: VREF34, IN3, IN4, IN2, IN1, VREF12. All low = outputs high impedance, and the
// driver enters standby after 1 ms.
constexpr uint8_t DRIVER_PINS[] = {4, 5, 6, 7, 8, 9};
constexpr uint8_t PIN_CS = A2;       // PB09, CSn of the AS5047D
constexpr uint8_t PIN_SYNC = 10;     // PA18, header J3 pin 1 ("SS D10"), 3.3 V, not level-shifted
constexpr uint8_t PIN_STATUS = 13;   // PA17, LED: on while streaming

#define CS_LOW() (PORT->Group[PORTB].OUTCLR.reg = PORT_PB09)
#define CS_HIGH() (PORT->Group[PORTB].OUTSET.reg = PORT_PB09)
#define SYNC_LOW() (PORT->Group[PORTA].OUTCLR.reg = PORT_PA18)
#define SYNC_HIGH() (PORT->Group[PORTA].OUTSET.reg = PORT_PA18)

// AS5047D registers
constexpr uint16_t REG_NOP = 0x0000;
constexpr uint16_t REG_ERRFL = 0x0001;  // cleared by reading it
constexpr uint16_t REG_SETTINGS1 = 0x0018;
constexpr uint16_t REG_DIAAGC = 0x3FFC;
constexpr uint16_t REG_MAG = 0x3FFD;
constexpr uint16_t REG_ANGLEUNC = 0x3FFE;
constexpr uint16_t REG_ANGLECOM = 0x3FFF;

constexpr uint32_t TIMER_HZ = 48000000 / 8;
constexpr uint32_t RATE_MIN = 100, RATE_MAX = 10000;

// Ring buffer: written by the timer interrupt only, read by loop() only.
constexpr uint32_t RING_SIZE = 1024;  // records, a power of two (16 KB, 102 ms at 10 kHz)
static Record ring[RING_SIZE];
static volatile uint32_t ringHead = 0, ringTail = 0;

static uint32_t rateHz = 10000;
static uint32_t syncInterval = 1000;
static volatile bool sampling = false;
static bool streaming = false;
static volatile uint32_t sampleCount = 0, droppedCount = 0;
static uint32_t untilSync = 0;
static bool overrun = false;

// Runs before USB is attached and before setup().
void initVariant() {
    for (uint8_t pin : DRIVER_PINS) {
        digitalWrite(pin, LOW);
        pinMode(pin, OUTPUT);
        digitalWrite(pin, LOW);
    }
    pinMode(PIN_SYNC, OUTPUT);
    digitalWrite(PIN_SYNC, LOW);
}

// --- AS5047D ---

// At least 350 ns: tL (CSn low to the first clock) and tCSn (CSn high between frames).
static inline void wait350ns() {
    __asm__ volatile(".rept 17\n nop\n .endr");
}

static inline bool oddParity(uint16_t v) {
    v ^= v >> 8;
    v ^= v >> 4;
    v ^= v >> 2;
    v ^= v >> 1;
    return v & 1;
}

static inline uint16_t readCommand(uint16_t address) {
    const uint16_t v = 0x4000 | address;
    return oddParity(v) ? (v | 0x8000) : v;
}

// One 16-bit frame up to, but not including, the rising edge of CSn.
static inline uint16_t frameOpen(uint16_t out) {
    CS_LOW();
    wait350ns();
    const uint16_t hi = SPI.transfer(out >> 8);
    return (hi << 8) | SPI.transfer(out & 0xFF);
}

static uint16_t replyFlags(uint16_t reply) {
    return (oddParity(reply) ? FLAG_PARITY : 0) | ((reply & 0x4000) ? FLAG_EF : 0);
}

// Reads one register (only while not sampling, or from the timer interrupt).
static uint16_t readRegister(uint16_t address, uint16_t &flags) {
    frameOpen(readCommand(address));
    CS_HIGH();
    wait350ns();
    const uint16_t reply = frameOpen(readCommand(REG_NOP));
    CS_HIGH();
    wait350ns();
    flags |= replyFlags(reply);
    return reply & 0x3FFF;
}

// --- sampling ---

void TC5_Handler() {
    TC5->COUNT16.INTFLAG.reg = TC_INTFLAG_MC0;
    if (!sampling) return;

    uint16_t flags = 0;
    const bool pulse = untilSync == 0;
    untilSync = (pulse ? syncInterval : untilSync) - 1;

    // The AS5047D samples the register at the rising edge of CSn of the command frame and
    // sends it in the next frame, so the pulse and the timestamp are taken at that edge.
    frameOpen(readCommand(REG_ANGLECOM));
    CS_HIGH();
    if (pulse) SYNC_HIGH();
    const uint32_t t = micros();
    wait350ns();
    const uint16_t reply = frameOpen(readCommand(REG_NOP));
    CS_HIGH();
    SYNC_LOW();

    flags |= replyFlags(reply);
    if (flags & FLAG_EF) {
        uint16_t ignored = 0;
        wait350ns();
        readRegister(REG_ERRFL, ignored);  // clears the error
    }
    if (pulse) flags |= FLAG_SYNC;

    const uint32_t seq = sampleCount++;
    const uint32_t head = ringHead;
    if (head - ringTail >= RING_SIZE) {
        droppedCount++;
        overrun = true;
        return;
    }
    if (overrun) {
        flags |= FLAG_OVERRUN;
        overrun = false;
    }
    Record &r = ring[head % RING_SIZE];
    r.flags = flags;
    r.seq = seq;
    r.t_us = t;
    r.angle = reply & 0x3FFF;
    sealRecord(r);
    __DMB();
    ringHead = head + 1;
}

static void timerSync() {
    while (TC5->COUNT16.STATUS.bit.SYNCBUSY) {}
}

static void timerStop() {
    NVIC_DisableIRQ(TC5_IRQn);
    TC5->COUNT16.CTRLA.reg &= ~TC_CTRLA_ENABLE;
    timerSync();
}

static uint32_t timerPeriod() { return TIMER_HZ / rateHz; }

static void timerStart() {
    GCLK->CLKCTRL.reg = GCLK_CLKCTRL_CLKEN | GCLK_CLKCTRL_GEN_GCLK0 | GCLK_CLKCTRL_ID_TC4_TC5;
    while (GCLK->STATUS.bit.SYNCBUSY) {}
    PM->APBCMASK.reg |= PM_APBCMASK_TC5;
    TC5->COUNT16.CTRLA.reg = TC_CTRLA_SWRST;
    timerSync();
    while (TC5->COUNT16.CTRLA.bit.SWRST) {}
    TC5->COUNT16.CTRLA.reg = TC_CTRLA_MODE_COUNT16 | TC_CTRLA_WAVEGEN_MFRQ | TC_CTRLA_PRESCALER_DIV8;
    timerSync();
    TC5->COUNT16.CC[0].reg = timerPeriod() - 1;
    timerSync();
    TC5->COUNT16.INTENSET.reg = TC_INTENSET_MC0;
    // Sampling preempts USB, so USB traffic does not add jitter.
    NVIC_SetPriority(USB_IRQn, 1);
    NVIC_SetPriority(TC5_IRQn, 0);
    NVIC_ClearPendingIRQ(TC5_IRQn);
    NVIC_EnableIRQ(TC5_IRQn);
    TC5->COUNT16.CTRLA.reg |= TC_CTRLA_ENABLE;
    timerSync();
}

static void startStream() {
    ringHead = ringTail = 0;
    sampleCount = droppedCount = 0;
    untilSync = 0;  // the first sample has a pulse
    overrun = false;
    streaming = sampling = true;
    digitalWrite(PIN_STATUS, HIGH);
    timerStart();
}

static void stopSampling() {
    sampling = false;
    timerStop();
    SYNC_LOW();
    digitalWrite(PIN_STATUS, LOW);
}

// One USB packet at most, so a write is sent completely or not at all.
static bool sendPacket(const void *data, size_t size) {
    return SerialUSB.write(static_cast<const uint8_t *>(data), size) == size;
}

static void drain(bool all) {
    constexpr uint32_t PER_PACKET = 64 / sizeof(Record);
    const uint32_t tail = ringTail;
    const uint32_t available = ringHead - tail;
    if (available == 0 || (available < PER_PACKET && !all)) return;
    uint32_t n = min(available, PER_PACKET);
    n = min(n, RING_SIZE - tail % RING_SIZE);
    if (sendPacket(&ring[tail % RING_SIZE], n * sizeof(Record))) ringTail = tail + n;
}

static void finishStream() {
    stopSampling();
    while (ringHead != ringTail && SerialUSB.dtr()) drain(true);
    Record end = {};
    end.flags = FLAG_END;
    end.seq = sampleCount;
    end.t_us = droppedCount;
    sealRecord(end);
    if (SerialUSB.dtr()) sendPacket(&end, sizeof(end));
    streaming = false;
}

// --- commands (one per line, answered with one line of JSON) ---

static void reply(const char *format, ...) __attribute__((format(printf, 1, 2)));
static void reply(const char *format, ...) {
    char line[256];
    va_list args;
    va_start(args, format);
    vsnprintf(line, sizeof(line), format, args);
    va_end(args);
    SerialUSB.println(line);
}

static void replyInfo() {
    // The rate is a whole number of timer periods; period_ticks is of a 6 MHz clock.
    reply("{\"name\":\"%s\",\"version\":\"%s\",\"rate\":%lu,\"period_ticks\":%lu,\"tick_hz\":%lu,"
          "\"sync_interval\":%lu,\"record_size\":%u}",
          FW_NAME, FW_VERSION, rateHz, timerPeriod(), TIMER_HZ, syncInterval, (unsigned)sizeof(Record));
}

static void replyDiagnostics() {
    uint16_t flags = 0, ignored = 0;
    readRegister(REG_ERRFL, ignored);  // clear errors from before
    const uint16_t diaagc = readRegister(REG_DIAAGC, flags);
    const uint16_t mag = readRegister(REG_MAG, flags);
    const uint16_t angle = readRegister(REG_ANGLECOM, flags);
    const uint16_t angleUnc = readRegister(REG_ANGLEUNC, flags);
    const uint16_t settings1 = readRegister(REG_SETTINGS1, flags);
    const uint16_t errfl = readRegister(REG_ERRFL, flags);
    reply("{\"diaagc\":%u,\"mag\":%u,\"angle\":%u,\"angle_unc\":%u,\"settings1\":%u,\"errfl\":%u,"
          "\"parity_error\":%d,\"ef\":%d}",
          diaagc, mag, angle, angleUnc, settings1, errfl, !!(flags & FLAG_PARITY), !!(flags & FLAG_EF));
}

static void setNumber(const char *text, uint32_t &target, uint32_t low, uint32_t high) {
    char *end;
    const unsigned long value = strtoul(text, &end, 10);
    if (end == text || *end || value < low || value > high) {
        reply("{\"error\":\"value must be %lu-%lu\"}", low, high);
        return;
    }
    target = value;
    replyInfo();
}

static void runCommand(const char *line) {
    if (streaming) {
        // Text would be mixed with the records, so only the stop is accepted.
        if (line[0] == 'x' && !line[1]) finishStream();
        return;
    }
    switch (line[0]) {
    case 'i': replyInfo(); break;
    case 'd': replyDiagnostics(); break;
    case 'r': setNumber(line + 1, rateHz, RATE_MIN, RATE_MAX); break;
    case 'n': setNumber(line + 1, syncInterval, 1, 1000000); break;
    case 'g': startStream(); break;
    case 'x': replyInfo(); break;  // not streaming: nothing to stop
    default: reply("{\"error\":\"unknown command\"}");
    }
}

static void pollCommands() {
    static char line[24];
    static size_t length = 0;
    while (SerialUSB.available()) {
        const char c = SerialUSB.read();
        if (c == '\n' || c == '\r') {
            line[length] = 0;
            if (length) runCommand(line);
            length = 0;
        } else if (length < sizeof(line) - 1) {
            line[length++] = c;
        }
    }
}

void setup() {
    pinMode(PIN_STATUS, OUTPUT);
    digitalWrite(PIN_STATUS, LOW);
    digitalWrite(PIN_CS, HIGH);
    pinMode(PIN_CS, OUTPUT);
    digitalWrite(PIN_CS, HIGH);
    SPI.begin();
    SPI.beginTransaction(SPISettings(8000000, MSBFIRST, SPI_MODE1));  // maximum 10 MHz
    SerialUSB.begin(115200);
}

void loop() {
    pollCommands();
    if (!streaming) return;
    if (!SerialUSB.dtr()) {  // the host closed the port
        stopSampling();
        streaming = false;
        return;
    }
    drain(false);
}
