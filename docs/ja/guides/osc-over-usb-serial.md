---
title: USBシリアルでのOSC
---

# USBシリアルでのOSC

ファームウェアv2.4.0から、ボードはUSBシリアルポートでOSCメッセージを受け取れます。[診断](../maintenance/usb-serial-diagnosis.md)の1文字コマンドと同じポートです。このページは、自分でクライアントを作る人（たとえばPythonのpyserial、Max、TouchDesignerなど）向けです。[ブラウザ設定ツール](../connections/browser-config-tool.md#test-run)の**Test run**タブと**Commands**タブはこの機能を使っています。ツールを使うだけなら、このページは要りません。

## できること {#what}

- すべてのOSCコマンドが使えます。ネットワークがなくても、[`/setDestIp`](../reference/system-settings.md#setdestip)の前でも使えます。ボードにはUSBをつなぎ、モータを動かすときはモータ電源も入れます。
- OSCアドレスと引数は、UDPのときと同じです。[OSCリファレンス](../reference/index.md)をご覧ください。
- UDPも、今までどおり同時に使えます。両者は混ざりません。返信は、コマンドを受け取ったポートにだけ返ります。

!!! danger "ファームウェアv2.3.0以前にはフレームを送らないでください"
    これらのバージョンは、USBシリアルポートのバイトをすべて1文字コマンドとして読みます。フレームのバイトがそのコマンドとして実行され、`R`ならボードが再起動し、`t`なら全モータが動きます。**先にボードを確かめてください**（[送る前にボードを確かめる](#check)をご覧ください）。

## 送る前にボードを確かめる {#check}

`T`（状態を1行のJSONで出力するだけの診断コマンド）を送り、返信の`board`を読みます。`board.oscSerial`があり、1以上のときだけ、フレームを送ってください。`board.firmwareVersion`はファームウェアのバージョンです（たとえば`[2, 4, 0]`）。

`oscSerial`は、このインターフェースのレベルです。あとのファームウェアは、機能を足すときに値を上げ、小さい値が約束する内容は保ちます。そのため、`== 1`ではなく`oscSerial >= 1`で判定してください。`G`（保存された設定をJSONで出力するコマンド）の`board`にも、`oscSerial`があります。

`oscSerial`を知らないファームウェアは、返信に`oscSerial`を含めません。下のPythonの例では、そのとき`board.get("oscSerial", 0) >= 1`は偽になります。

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

（この例は、ボードと同じように答える代役に対して実行したもので、ボードでは実行していません。）

## フレーム {#frame}

OSCメッセージは、SLIP（RFC 1055）のフレームとして送ります。END、メッセージ、ENDの順です。

| バイト | 名前 | 用途 |
| --- | --- | --- |
| `0xC0` | END | メッセージの前と後 |
| `0xDB` | ESC | エスケープシーケンスの開始 |
| `0xDC` | ESC_END | ESCの次。メッセージの中のバイト`0xC0` |
| `0xDD` | ESC_ESC | ESCの次。メッセージの中のバイト`0xDB` |

- **フレームの始まりは、ENDの次が`/`のところだけです。** `/`はOSCアドレスの先頭のバイトです。同じポートには診断のテキストも流れ、その中に`0xC0`が現れることがあるためです。
- OSCバンドル（`#bundle`）は受け付けません。1つのフレームには1つのメッセージを入れてください。
- 512バイトを超えるメッセージや、エスケープシーケンスの誤りには、`/error/osc OscSyntaxError`を返します。
- 1sの間、1バイトも届かなかったフレームは、破棄します。途中で切れたフレームが、あとから入力する診断コマンドを巻き込まないようにするためです。
- 1つのENDで、フレームの終わりと次のフレームの始まりを兼ねることもできます。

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

返信を読むには、ポートから届いたバイトをENDで区切り、`/`で始まる部分を取り出して、エスケープシーケンスを元に戻します。フレームの間には、診断のテキスト（たとえば`T`のあとに届く行）が入ることがあります。デコードまで含んだ完全な例は、このページの最後にあります。

## 返信、通知、アラーム {#replies}

- **フレームへの返信は、USBシリアルにだけ返ります。** UDPへの返信は、UDPにだけ返ります。ネットワーク上のクライアントには、USBで行った操作の返信は届きません。
- **通知とアラーム**（たとえば[`/position`](../reference/automatically-sent-messages.md#position)、`/overCurrent`、[`/swEvent`](../reference/automatically-sent-messages.md#swevent)）は、最後のフレームから3sの間、USBシリアルにも送られます。UDPの送信先には、今までどおり送られます。受け続けるには、3sに1回以上、フレームを送ってください。
- エラーはUDPと同じように送られます（[エラー](communication-and-messages.md#errors)をご覧ください）。コマンドを送ったポートに返ります。設定で`reportError`がオフのときは、ボードは何も知らせずに拒否します。
- USBシリアルからの[`/setDestIp`](../reference/system-settings.md#setdestip)は、何も変更せず、`/error/command CommandIgnored 255`を返します。USBシリアルへの返信に送信先は要りません。

## ホストがいなくなるとモータが止まる {#stop}

USBシリアルのフレームで動かしたモータは、次のときに、ボードが[`/softStop`](../reference/motor-control.md#softstop)と同じ処理で止めます。

- 有効なフレームが1s届かなかったとき
- ホストがポートを閉じたとき（DTRが落ちたとき）

クライアントが固まったり、ケーブルが抜けたりしたときのための決まりです。**モータが動いている間は、約250msごとにメッセージを送ってください。** たとえば`/getVersion`です。有効なメッセージであれば、どれでもモータは動き続けます。

- 止めるのは、USBシリアルで動かしたモータだけです。最後にUDPのメッセージで動かしたモータは止めません。USBシリアルにフレームがなければ、何も変わりません。
- `{`や`F<path>`が、残りの入力を待っている間（最長で約10s）も、この決まりは働きます。これらのコマンドのバイトは、メッセージとは数えません。送る前に、モータを止めてください。
- カードへの保存（`/saveConfig`、`{`）では、モータは止まりません。保存が終わると、1sの計測がやり直しになります。
- 電磁ブレーキを有効にしたモータも、停止は`/softStop`と同じ処理です。ブレーキはそのまま（解放中）で、モータは位置を保ちます。ブレーキをかけるには、[`/softHiZ`](../reference/motor-control.md#softhiz)を送ってください。ホストがいなくなったときの停止は、ブレーキを有効にしたSTEP400で確かめました。STEP800ではまだ確かめていません。USBケーブルを抜いたとき（LANなし）は、STEP400でブラウザ設定ツールを使って確かめました。モータは1s以内に止まり、ボードは再起動しませんでした。
- ポートを閉じるとセッションが終わります。pyserialはポートを開くときにDTRを上げます。モータを動かしている間は、ポートを開いたままにしてください。

## クライアントを作るときの注意 {#notes}

- ボードは、読まないホストを待ちません。ホストがポートを読んでいないと、ボードは送るフレームを破棄します（`p`の`serialDropped`。[診断](../maintenance/usb-serial-diagnosis.md#commands)をご覧ください）。返信が要らないときも、ポートを読み続けてください。
- 診断コマンドも、同じポートで使えます。診断コマンドが出力するテキストや、ボードが自分で出力するテキスト（たとえば`Ethernet link up`）は、フレームの間に届きます。
- コマンドの結果は、UDPのときと同じです。[`/activate 1`](../reference/brake.md#activate)で励磁したモータは、ホストが切断されても励磁されたままです。前の節の停止は減速停止で、無励磁にするものではありません。離れる前に、`/softHiZ`か`/hardHiZ`を自分で送ってください。

## 既知の問題 {#known-issue}

STEP400では、LANをつないだままUSBケーブルを抜くと、ボードが再起動することがあります（v2.4.0より前と同じです）。先にモータを止めてください。[STEP400](../hardware/step400.md#usb-unplug)をご覧ください。

## 完全な例 {#example}

`/getVersion`を送り、返信を表示します。先に、[送る前にボードを確かめる](#check)の例でボードを確かめてください。（ボードと同じように答える代役に対して実行したもので、ボードでは実行していません。）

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

出力は、`('/version', ['STEP400_R1_UNIVERSAL 2.4.0 ...'])`の形です。

## 関連するページ {#related}

- [USBシリアルポートによる診断](../maintenance/usb-serial-diagnosis.md): 1文字コマンド、`oscSerial`、`p`のカウンタ
- [ブラウザ設定ツール](../connections/browser-config-tool.md): Test runタブとCommandsタブ
- [通信とメッセージ](communication-and-messages.md): 返信、通知、エラー
