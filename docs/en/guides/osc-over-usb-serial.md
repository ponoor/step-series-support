---
title: OSC over USB serial
---

# OSC over USB serial

From firmware v2.4.0, the board accepts OSC messages on the USB serial port, next to the one-letter commands of the [diagnosis](../maintenance/usb-serial-diagnosis.md). This page is for people who write their own client (for example in Python with pyserial, in Max or in TouchDesigner). The [browser configuration tool](../connections/browser-config-tool.md#test-run) uses it for its **Test run** and **Commands** tabs; you do not need this page to use the tool.

## What you can do {#what}

- All OSC commands work, with no network and before [`/setDestIp`](../reference/system-settings.md#setdestip). The board needs USB, and the motor power for the motors.
- The OSC addresses and arguments are the same as over UDP. See the [OSC reference](../reference/index.md).
- UDP works as before and at the same time. The two do not mix: a reply goes only to the port that the command came from.

!!! danger "Do not send a frame to firmware v2.3.0 or earlier"
    These versions read every byte of the USB serial port as a one-letter command. The bytes of a frame are executed as such commands: `R` restarts the board and `t` moves all the motors. **Check the board first** (see [Checking the board before you send](#check)).

## Checking the board before you send {#check}

Send `T` (a diagnosis command that only prints the status as one line of JSON) and read `board` of the reply. Send a frame only if `board.oscSerial` is there and is 1 or more. `board.firmwareVersion` is the version of the firmware (for example `[2, 4, 0]`).

`oscSerial` is the level of this interface. A later firmware raises it when it adds something and keeps what the lower values promise, so test for `oscSerial >= 1`, not for `== 1`. `G` (the saved settings as JSON) has `oscSerial` in `board` too.

The firmware that does not know `oscSerial` does not have it in the reply. In the Python example below, `board.get("oscSerial", 0) >= 1` is false for it.

```python
import json
import sys
import time

import serial  # pip install pyserial


def read_board_info(port, timeout=3.0):
    """Send the diagnosis command T (it only prints) and return `board` of its reply."""
    port.reset_input_buffer()
    port.write(b"T")
    deadline = time.time() + timeout
    while time.time() < deadline:
        line = port.readline().decode("utf-8", "replace").strip()
        if line.startswith("{"):
            try:
                return json.loads(line)["board"]
            except (ValueError, KeyError):
                pass
    return None


port = serial.Serial(sys.argv[1], 115200, timeout=0.5)  # the baud rate is ignored
board = read_board_info(port)
if board is None:
    sys.exit("No answer to T. Is this the port of the board?")
if board.get("oscSerial", 0) >= 1:
    print("OK to send frames:", board["product"], board["firmwareVersion"])
else:
    sys.exit("This firmware does not accept OSC frames. Do not send any.")
```

(This example was run against a stand-in that answers like the board, not against a board.)

## The frame {#frame}

An OSC message is sent as a SLIP frame (RFC 1055): an END, the message, and an END.

| Byte | Name | Use |
| --- | --- | --- |
| `0xC0` | END | Before and after the message |
| `0xDB` | ESC | Starts an escape sequence |
| `0xDC` | ESC_END | After ESC: the byte `0xC0` in the message |
| `0xDD` | ESC_ESC | After ESC: the byte `0xDB` in the message |

- **A frame starts only where an END is followed by `/`**, the first byte of an OSC address. The port also carries the text of the diagnosis, in which `0xC0` can occur.
- An OSC bundle (`#bundle`) is not accepted. Send one message in a frame.
- A message of more than 512 bytes, or with a wrong escape sequence, is answered with `/error/osc OscSyntaxError`.
- A frame that gets no byte for 1 s is given up. This keeps a frame that was cut off from swallowing the diagnosis commands that you type later.
- One END can end a frame and start the next one.

```python
import struct

END, ESC, ESC_END, ESC_ESC = 0xC0, 0xDB, 0xDC, 0xDD


def osc_message(address, *args):
    """An OSC message with int (i), float (f) and string (s) arguments."""
    def pad(b):
        return b + b"\0" * (4 - len(b) % 4)

    tags, data = ",", b""
    for a in args:
        if isinstance(a, int):
            tags, data = tags + "i", data + struct.pack(">i", a)
        elif isinstance(a, float):
            tags, data = tags + "f", data + struct.pack(">f", a)
        else:
            tags, data = tags + "s", data + pad(str(a).encode())
    return pad(address.encode()) + pad(tags.encode()) + data


def slip_encode(message):
    body = message.replace(bytes([ESC]), bytes([ESC, ESC_ESC])).replace(
        bytes([END]), bytes([ESC, ESC_END]))
    return bytes([END]) + body + bytes([END])


port.write(slip_encode(osc_message("/getVersion")))
```

To read the replies, split what comes from the port at the END bytes, take the pieces that start with `/`, and undo the escape sequences. The text of the diagnosis (for example the lines that you get after `T`) can be between the frames. A complete example with the decoding is at the end of this page.

## Replies, reports and alarms {#replies}

- **The replies to a frame go to USB serial only**, and the replies to UDP go to UDP only. A client on the network does not see what you do over USB.
- **Reports and alarms** (for example [`/position`](../reference/automatically-sent-messages.md#position), `/overCurrent`, [`/swEvent`](../reference/automatically-sent-messages.md#swevent)) go to USB serial too, for 3 s after the last frame. They go to the destination of UDP as before. To keep receiving them, send a frame at least every 3 s.
- Errors are sent as for UDP (see [Errors](communication-and-messages.md#errors)), to the port that sent the command. With `reportError` off in the settings, the board refuses silently.
- [`/setDestIp`](../reference/system-settings.md#setdestip) from USB serial changes nothing and is answered with `/error/command CommandIgnored 255`: a reply to USB serial needs no destination.

## Motors stop when the host is gone {#stop}

A motor that was started by a frame from USB serial is stopped by the board, as by [`/softStop`](../reference/motor-control.md#softstop), when

- no valid frame came for 1 s, or
- the host closed the port (the DTR line dropped).

This is a rule against a client that hangs or loses the cable. **Send a message about every 250 ms while a motor runs**, for example `/getVersion`. Any valid message keeps the motors going.

- Only the motors that USB serial started are stopped. A motor that was last moved by a UDP message is not stopped. Without frames on USB serial, nothing changes.
- The rule holds also while `{` or `F<path>` waits for the rest of its input (up to about 10 s). The bytes of these commands do not count as a message. Stop the motors before you send them.
- A save to the card (`/saveConfig`, `{`) does not stop the motors. The 1 s starts again when the save is done.
- For a motor whose electromagnetic brake is enabled, the stop is the same as `/softStop`: the brake stays as it is (released) and the motor holds its position. Send [`/softHiZ`](../reference/motor-control.md#softhiz) to engage the brake. The stop at the loss of the host was checked on a STEP400 with the brake enabled; it has not been checked on a STEP800. Pulling out the USB cable (with no Ethernet cable) was checked on a STEP400 with the configuration tool: the motor stopped within 1 s and the board did not restart.
- Closing the port ends the session, and pyserial raises DTR when it opens a port. Keep the port open for as long as you drive the motors.

## Notes for writing a client {#notes}

- The board does not wait for a host that does not read: if the host does not read the port, the board drops the frames that it sends (`serialDropped` of `p`, see [Diagnosis](../maintenance/usb-serial-diagnosis.md#commands)). Read the port all the time, also when you do not need the replies.
- The diagnosis commands still work on the same port. The text that they print (and the text that the board prints by itself, for example `Ethernet link up`) comes between the frames.
- The commands give the same results as over UDP. A motor that you energized with [`/activate 1`](../reference/brake.md#activate) stays energized when the host disconnects: the stop of the previous section is a soft stop, not a switch-off. Send `/softHiZ` or `/hardHiZ` yourself before you leave.

## Known issue {#known-issue}

On the STEP400, pulling out the USB cable while the Ethernet cable is connected can restart the board (the same as before v2.4.0). Stop the motors first. See [STEP400](../hardware/step400.md#usb-unplug).

## A complete example {#example}

This sends `/getVersion` and prints the reply. Check the board with the example of [Checking the board before you send](#check) first. (It was run against a stand-in that answers like the board, not against a board.)

```python
import struct
import sys
import time

import serial  # pip install pyserial

END, ESC, ESC_END, ESC_ESC = 0xC0, 0xDB, 0xDC, 0xDD


def osc_message(address, *args):
    def pad(b):
        return b + b"\0" * (4 - len(b) % 4)

    tags, data = ",", b""
    for a in args:
        if isinstance(a, int):
            tags, data = tags + "i", data + struct.pack(">i", a)
        elif isinstance(a, float):
            tags, data = tags + "f", data + struct.pack(">f", a)
        else:
            tags, data = tags + "s", data + pad(str(a).encode())
    return pad(address.encode()) + pad(tags.encode()) + data


def slip_encode(message):
    body = message.replace(bytes([ESC]), bytes([ESC, ESC_ESC])).replace(
        bytes([END]), bytes([ESC, ESC_END]))
    return bytes([END]) + body + bytes([END])


def slip_decode(frame):
    return frame.replace(bytes([ESC, ESC_END]), bytes([END])).replace(
        bytes([ESC, ESC_ESC]), bytes([ESC]))


def parse_osc(message):
    """Address and arguments of a message (i, f, s only)."""
    def read_string(pos):
        end = message.index(b"\0", pos)
        return message[pos:end].decode(), (end + 4) & ~3

    address, pos = read_string(0)
    tags, pos = read_string(pos)
    args = []
    for t in tags[1:]:
        if t == "i":
            args.append(struct.unpack_from(">i", message, pos)[0]); pos += 4
        elif t == "f":
            args.append(struct.unpack_from(">f", message, pos)[0]); pos += 4
        elif t == "s":
            s, pos = read_string(pos); args.append(s)
    return address, args


def read_frames(port, wait):
    """The frames that arrive in `wait` seconds. The text between them is dropped."""
    buffer, deadline = b"", time.time() + wait
    while time.time() < deadline:
        buffer += port.read(256)
    frames = []
    for piece in buffer.split(bytes([END]))[1:-1]:  # between two ENDs
        if piece.startswith(b"/") or piece.startswith(bytes([ESC])):
            frames.append(slip_decode(piece))
    return frames


port = serial.Serial(sys.argv[1], 115200, timeout=0.1)
port.write(slip_encode(osc_message("/getVersion")))
for frame in read_frames(port, 0.5):
    print(parse_osc(frame))
```

The output has the form `('/version', ['STEP400_R1_UNIVERSAL 2.4.0 ...'])`.

## Related pages {#related}

- [Diagnosis via USB serial port](../maintenance/usb-serial-diagnosis.md): the one-letter commands, `oscSerial` and the counters of `p`.
- [Browser configuration tool](../connections/browser-config-tool.md): the Test run and Commands tabs.
- [Communication and messages](communication-and-messages.md): replies, reports and errors.
