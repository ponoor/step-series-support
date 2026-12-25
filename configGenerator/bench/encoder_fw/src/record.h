// Binary record sent over USB CDC for each sample (little-endian, 16 bytes).
// Keep in step with RECORD_DTYPE in ../../bench/encoder.py.
#pragma once
#include <stdint.h>

constexpr uint16_t RECORD_MAGIC = 0xA55A;

enum RecordFlags : uint16_t {
    FLAG_SYNC = 1 << 0,     // the sync pin was pulsed for this sample
    FLAG_PARITY = 1 << 1,   // parity error in the reply of the AS5047D
    FLAG_EF = 1 << 2,       // error flag of the AS5047D (error in the command frame)
    FLAG_OVERRUN = 1 << 3,  // records were dropped just before this one (buffer full)
    FLAG_END = 1 << 15,     // last record: seq = samples taken, t_us = records dropped
};

struct Record {
    uint16_t magic;
    uint16_t flags;
    uint32_t seq;    // sample number from 0
    uint32_t t_us;   // micros() right after the angle was sampled
    uint16_t angle;  // ANGLECOM, 14 bit
    uint16_t sum;    // sum of the seven 16-bit words before it, modulo 65536
};
static_assert(sizeof(Record) == 16, "record layout");

inline void sealRecord(Record &r) {
    r.magic = RECORD_MAGIC;
    r.sum = static_cast<uint16_t>(r.magic + r.flags + (r.seq & 0xFFFF) + (r.seq >> 16) +
                                  (r.t_us & 0xFFFF) + (r.t_us >> 16) + r.angle);
}
