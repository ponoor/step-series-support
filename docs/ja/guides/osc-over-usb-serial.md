---
title: USBシリアルでのOSC
---

# USBシリアルでのOSC

ファームウェアv2.4.0から、ボードはUSBシリアルポートでOSCメッセージを受信できます。[診断](../maintenance/usb-serial-diagnosis.md)の1文字コマンドと同じポートです。このページの内容は、シリアルポートを使ったクライアントを作成する場合（たとえばPythonのpyserial、Max、TouchDesignerなど）向けです。[ブラウザ設定ツール](../connections/browser-config-tool.md#test-run)の**Test run**タブと**Commands**タブはこの機能を使っています。設定ツールを使うだけなら、このページの内容を確認する必要はありません。

## できること {#what}

- すべてのOSCコマンドが使えます。ネットワークがなくても、[`/setDestIp`](../reference/system-settings.md#setdestip)の前でも使えます。ボードにUSBを接続し、モータを動かすときはモータ電源も入れます。
- OSCアドレスと引数は、UDPのときと同じです。[OSCリファレンス](../reference/index.md)をご覧ください。
- UDPも、今までどおり同時に使えます。両者は混ざりません。返信は、コマンドを受け取ったポートにだけ返ります。

!!! danger "ファームウェアv2.3.0以前にはフレームを送信しないでください"
    これらのバージョンは、USBシリアルポートで受信したバイトをすべて1文字コマンドとして処理します。フレームのバイトがそのコマンドとして実行され、`R`ならボードが再起動し、`t`なら全モータが動きます。**先にボードのバージョンを確認してください**（[フレームを送信する前にボードを確認する](#check)をご覧ください）。

## フレームを送信する前にボードを確認する {#check}

`T`（状態を1行のJSONで出力するだけの診断コマンド）をボードに送信し、返信に含まれる`board`を読み込みます。`board.oscSerial`があり、1以上のときだけ、フレームを送信してください。`board.firmwareVersion`はファームウェアのバージョンです（たとえば`[2, 4, 0]`）。

`oscSerial`は、このインターフェースのレベルです。今後のファームウェアは、機能を追加するときに値を大きくします。小さい値が示す互換性は維持されます。そのため、`== 1`ではなく`oscSerial >= 1`で判定してください。`G`（保存された設定をJSONで出力するコマンド）の`board`にも、`oscSerial`があります。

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

## フレーム {#frame}

OSCメッセージは、SLIP（RFC 1055）のフレームにして、ボードに送信します。END、メッセージ、ENDの順に並べます。

| バイト | 名前 | 用途 |
| --- | --- | --- |
| `0xC0` | END | メッセージの前と後 |
| `0xDB` | ESC | エスケープシーケンスの開始 |
| `0xDC` | ESC_END | ESCの次。メッセージの中のバイト`0xC0` |
| `0xDD` | ESC_ESC | ESCの次。メッセージの中のバイト`0xDB` |

- **フレームの始まりは、ENDの次が`/`のところだけです。** `/`はOSCアドレスの先頭のバイトです。同じポートには診断のテキストも出力され、その中に`0xC0`が現れることがあるためです。
- OSCバンドル（`#bundle`）は受け付けません。1つのフレームには1つのメッセージを入れてください。
- 512バイトを超えるメッセージや、エスケープシーケンスの誤りに対して、ボードは`/error/osc OscSyntaxError`を返します。
- フレームの途中で1s間バイトが届かないと、ボードはそのフレームを破棄します。途中で切れたフレームが、あとから入力する診断コマンドに影響しないようにするためです。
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

返信を取り出すには、ポートから受信したバイト列をENDで区切り、`/`で始まる部分を取り出して、エスケープシーケンスを元のバイトに戻します。フレームの間には、診断のテキスト（たとえば`T`のあとに届く行）が入ることがあります。デコードまで含んだ完全な例は、このページの最後にあります。

## 返信、通知、アラーム {#replies}

- **フレームへの返信は、USBシリアルにだけ返ります。** UDPで受信したコマンドへの返信は、UDPにだけ返ります。USBシリアルで行った操作への返信は、ネットワーク上のクライアントには届きません。
- **通知とアラーム**（たとえば[`/position`](../reference/automatically-sent-messages.md#position)、`/overCurrent`、[`/swEvent`](../reference/automatically-sent-messages.md#swevent)）は、最後のフレームから3sの間、USBシリアルにも送信されます。UDPの送信先には、今までどおり送信されます。受信し続けるには、3sに1回以上、ボードにフレームを送信してください。
- エラーはUDPと同じ形式で通知されます（[エラー](communication-and-messages.md#errors)をご覧ください）。コマンドを受信したポートに返ります。設定で`reportError`がオフのときは、ボードはエラーを通知せずにコマンドを拒否します。
- USBシリアルからの[`/setDestIp`](../reference/system-settings.md#setdestip)は、ボードの設定を何も変更せず、`/error/command CommandIgnored 255`を返します。USBシリアルへの返信に送信先は要りません。

## 通信が途絶えた際のモータ自動停止 {#stop}

USBシリアルのフレームで動かしたモータは、次のどちらかの場合に、ボードが[`/softStop`](../reference/motor-control.md#softstop)と同じ処理で停止します。

- ボードが有効なフレームを1s受信しなかったとき
- ホストがポートを閉じたとき（DTRが落ちたとき）

クライアントが反応しなくなったり、ケーブルが抜けたりした場合に備えた動作です。**モータが動いている間は、約250msごとにボードにメッセージを送信してください。** たとえば`/getVersion`です。有効なメッセージであれば、どれでもモータは動き続けます。

- 停止の対象は、USBシリアルのフレームで動かしたモータだけです。最後にUDPのメッセージで動かしたモータは停止しません。USBシリアルのフレームを一度も受信していなければ、何も起きません。
- `{`や`F<path>`の後続の入力をボードが待っている間（最長で約10s）も、この動作は有効です。これらのコマンドのバイトは、メッセージとして数えません。これらを送信する前に、モータを停止してください。
- microSDカードへの保存中（`/saveConfig`、`{`）は、モータは停止しません。保存が終わると、1sの計測が最初からやり直されます。
- 電磁ブレーキを有効にしたモータも、停止は`/softStop`と同じ処理です。ブレーキはそのまま（解放中）で、モータは位置を保ちます。ブレーキをかけるには、[`/softHiZ`](../reference/motor-control.md#softhiz)をボードに送信してください。
- ポートを閉じるとセッションが終わります。pyserialはポートを開くときにDTRを上げます。モータを動かしている間は、ポートを開いたままにしてください。

## クライアントを作成する際の注意 {#notes}

- ボードは、ホストがデータを受信するのを待ちません。ホストがポートからデータを読み込んでいないと、ボードは送信するフレームを破棄します（`p`の`serialDropped`。[診断](../maintenance/usb-serial-diagnosis.md#commands)をご覧ください）。返信が不要な場合も、ポートからの読み込みを続けてください。
- 診断コマンドも、同じポートで使えます。診断コマンドが出力するテキストや、ボードが自分で出力するテキスト（たとえば`Ethernet link up`）は、フレームの間に届きます。
- コマンドの結果は、UDPのときと同じです。[`/activate 1`](../reference/brake.md#activate)で励磁したモータは、ホストが切断されても励磁されたままです。前の節の停止は減速停止で、無励磁にするものではありません。モータから離れる前に、`/softHiZ`か`/hardHiZ`をボードに送信してください。

## 既知の問題 {#known-issue}

STEP400では、LANをつないだままUSBケーブルを抜くと、ボードが再起動することがあります（v2.4.0より前と同じです）。USBケーブルを抜く前に、モータを停止してください。[STEP400](../hardware/step400.md#usb-unplug)をご覧ください。

## 完全な例 {#example}

`/getVersion`をボードに送信し、返信を表示します。先に、[フレームを送信する前にボードを確認する](#check)の例で、ボードのバージョンを確認してください。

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

## 動作確認について {#tested}

- このページのPythonの例は、ボードの代わりに返信するプログラムを相手に実行しました。実機のボードでは実行していません。
- ホストが切断されたときの停止は、ブレーキを有効にしたSTEP400で確認しました。STEP800では確認していません。
- USBケーブルを抜いたとき（LANなし）の停止は、STEP400でブラウザ設定ツールを使って確認しました。モータは1s以内に停止し、ボードは再起動しませんでした。

## 関連するページ {#related}

- [USBシリアルポートによる診断](../maintenance/usb-serial-diagnosis.md): 1文字コマンド、`oscSerial`、`p`のカウンタ
- [ブラウザ設定ツール](../connections/browser-config-tool.md): Test runタブとCommandsタブ
- [通信とメッセージ](communication-and-messages.md): 返信、通知、エラー
