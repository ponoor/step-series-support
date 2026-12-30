---
title: USBシリアル診断
---

# USBシリアル診断

ボードのUSBコネクタにPCをつないで、状態や設定を確認できます。ネットワークからボードに届かないときなど、トラブルシューティングに役立ちます。USBシリアルは、[ブラウザ設定ツール](../connections/browser-config-tool.md)が使うコマンドも、ファームウェアv2.4.0からはOSCメッセージも受け付けます（[このポートはOSCフレームも受け付ける](#osc-frames)をご覧ください）。

> このページの出力の例は、実機からの出力ではなく、ファームウェアv2.3.0のソースコードから作成しました。値は例です。

## 接続 {#connection}

ボードとPCを、USB Type-Cケーブルでつなぎます。USBから電源が供給されるのは、MCUと周辺回路だけです。この状態では、ドライバICに電源が入っていないので、ボードはドライバICと通信できません。モータの電源も入れてください。

USBを先につないで、モータの電源をあとから入れると、ドライバICは初期化されていない状態になります。ボードがドライバICを初期化するのは、起動するときだけだからです。先にモータの電源を入れてからUSBをつなぐか、モータの電源を入れたあとにRESETスイッチを押してください。すべてのモータ（255）に[`/resetMotorDriver`](../reference/motor-driver-settings.md#resetmotordriver)を送信してもよいです。

EthernetをつないだままUSBケーブルを抜くと、STEP400（R1）は再起動することがあります。ハードウェアの問題です。ケーブルを抜く前に、モータを停止してください。[STEP400](../hardware/step400.md#usb-unplug)をご覧ください。

## シリアルモニタ {#serial-monitor}

ボードは、PCからはArduino Zeroとして認識され、仮想シリアルポートになります。例として、Arduino IDEのシリアルモニタを使う手順を示します。シリアルポートで文字列を送受信できるソフトウェアなら、どれでも使えます。

### ポートの選択 {#port}

「Tools」->「Port」から、「Arduino Zero（Native USB Port）」を選びます。

![file](../../assets/images/image-1616473811329.png)

### シリアルモニタを開く {#open-monitor}

虫眼鏡のアイコンをクリックすると、シリアルモニタのウィンドウが開きます。

[![](../../assets/images/openserialmonitor-486x525.png)](../../assets/images/openserialmonitor.png)

### メニューを表示する {#menu}

上のテキストボックスに`m`と入力して、Sendボタン（またはReturnキー）を押します。接続できていれば、診断のメニューが表示されます。

![file](../../assets/images/image-1616474112646.png)

ファームウェアv2.4.0のメニュー（v2.3.0と同じ）は次のとおりです。

```
============== Diagnosis menu ==============
s: show status
c: show config
t: test motion
G: print config as JSON
T: print status as JSON
{: receive config JSON
F<filename>: set save filename
R: reboot board
p: print timing stats [us] and reset them
```

各コマンドを以下で説明します。Ethernetのリンクが変わったときは、`Ethernet link up`と`Ethernet link down`も表示されます。ARPに応答しない送信先への送信を停止したとき、再開したときにも、メッセージが表示されます。

## 状態（`s`） {#status}

`s`で、ハードウェアとファームウェアの状態が分かります。

### Firmware {#status-firmware}

```
============== Current Status ==============
-------------- Firmware --------------
Firmware name : STEP400_R1_UNIVERSAL
Firmware version : 2.3.0
Compile date : Dec 16 2026, 10:00:00
Applicable config version : 1.2
Loaded config version : 1.2 [CONFIG_VERSION_APPLICABLE]
Config and product match : Yes
```

ボードに書き込まれているファームウェアの情報です。`Firmware name`は製品によって異なります。

`Loaded config version`は、microSDカードから読み込んだ設定ファイルのバージョンです。設定とファームウェアのバージョンによって、次のどれかが表示されます。

| メッセージ | 説明 |
| --- | --- |
| CONFIG_VERSION_UNDEFINED | 設定のバージョンが未定義 |
| CONFIG_VERSION_NOTLOADED | 設定をmicroSDカードから読み込んでいない |
| CONFIG_VERSION_OLD | 設定のバージョンが古い |
| CONFIG_VERSION_APPLICABLE | 設定とファームウェアのバージョンが合っている |
| CONFIG_VERSION_NEW | 設定のバージョンが、ファームウェアより新しい（ファームウェアが古い） |

`Config and product match`は、設定ファイルの製品名（`information.targetProduct`）がボードの製品と違うときに`No`になります。

### DIPスイッチ {#status-dip-switch}

```
-------------- DIP Switch --------------
BIN : 0000 0001
DEC : 1
```

ボードがDIPスイッチから読み取ったIDです。

- `BIN`: スイッチを0と1で表します。この出力では、最も下の桁が右にありますが、ボード上では左にあります（STEP400のDIPSW1）。
- `DEC`: IDを10進数で表します。

### Ethernet {#status-ethernet}

```
-------------- Ethernet --------------
Ethernet hardware status: 3 -EthernetW5500
Ethernet link status: 1 -LinkON
isDestIpSet : Yes
Destination Ip : 10.0.0.10
Current My Ip : 10.0.0.101
Current MAC address : 60:95:CE:10:06:01
Destination MAC address : AA:BB:CC:DD:EE:FF
Current outPort : 50101
```

- `Ethernet hardware status`: EthernetコントローラのW5500の状態です。正常なら`EthernetW5500`です。`EthernetNoHardware`は、ボードがW5500と通信できないことを表します。
- `Ethernet link status`: `LinkON`（リンクしている）、`LinkOff`（リンクしていない）、`Unknown`（状態を取得できない）のどれかです。
- `isDestIpSet`: 送信先が設定されていて、ボードがOSCメッセージを送信できるときに`Yes`です。つまり、[`/setDestIp`](../reference/system-settings.md#setdestip)を受信している（または、受信前にも送信する設定になっている）ときです。
- `Destination Ip`、`Current My Ip`、`Current MAC address`、`Current outPort`: 送信先と、ボードが今使っているIPアドレス、MACアドレス、送信ポートです。IDが加算されています。
- `Destination MAC address`: 最後の送信の送信先のMACアドレスです。最後の送信がブロードキャストだったときは、`FF:FF:FF:FF:FF:FF`です。

### microSD {#status-microsd}

```
-------------- microSD --------------
SD library initialize succeeded : Yes
SD config file open succeeded : Yes
SD config JSON parse succeeded : Yes
Config values clamped or ignored: 2
  currentMode.TVAL_RUN[0]: out of range, clamped
  driverSettings.homingSpeed[1]: wrong type, ignored
```

（最後の3行は、ファームウェアのソースから組み立てた例です。）

- `SD library initialize succeeded`: カードが挿されていないとき（またはカードがexFATのとき）は`No`です。
- `SD config file open succeeded`: カードの設定ファイルを開けたかどうかです。
- `SD config JSON parse succeeded`: ファイルの内容（JSON）を解析できたかどうかです。受け付けなかったファイルは適用されません。[microSDカードでの設定](../connections/microsd-card.md#order)をご覧ください。
- `Config values clamped or ignored`（v2.3.0から。あるときだけ）: ファイルの値のうち、範囲内に制限した値と、型が違うために無視した値の数です。続けて、1つにつき1行（24行まで）を表示します。1行は`<セクション>.<キー>: ...`の形で、配列の要素には`[n]`が付きます（`[0]`がモータ1）。種類は`out of range, clamped`（範囲内に制限）と`wrong type, ignored`（型が違うので無視）の2つです。オブジェクトでないセクションは`<セクション>: not an object, ignored`と表示されます。[範囲外の値と型の違う値](../connections/microsd-card.md#values-out-of-range)をご覧ください。

### モータドライバ {#status-motor-driver}

```
-------------- Motor Driver --------------
Motor driver SPI connection established : Yes
Driver ID#1
	ABS_POS: 0x00 (0step)
	EL_POS: 0x00 (Fullstep:0, Microstep:0)
	...
	OCD_TH: 0x0F (5000.0mA)
	STALL_TH: 0x1F (10000.0mA)
	...
	STATUS: 0xE603
	  High impedance state : Yes
	  BUSY : No
	  Motor direction : Reverse
	  Motor status : Stopped
	  UVLO (Undervoltage lock out) : No
	  UVLO_ADC (ADCIN undervoltage) : No
	  Thermal status : Normal
	  OCD (Overcurrent detection) : No
	  Stalled : No
	  SW_F: 0 -HOME sensor input open.
```

- `Motor driver SPI connection established`: `No`は、ボードがドライバICと通信できないことを表します。モータの電源が切れているのかもしれません。
- 各ドライバの詳細は、通信できているときだけ表示されます。レジスタ（位置、速度、KVAL、閾値、アラームの有効、CONFIGレジスタとそのフィールド）と、STATUSレジスタです。`OCD_TH`と`STALL_TH`の電流は、ボードのドライバに合わせて計算した値です。ドライバICは、モータ1から4（STEP400）、モータ1から8（STEP800）の順に表示されます。STEP400では、`UVLO_ADC`の行も表示されます。STEP400では、LIMITスイッチがオンになるとADCINがGNDに引かれて、`Yes`になります。
- STATUSのフラグは、ラッチされたフラグを消さずに読み出しています。

### モード {#status-modes}

```
-------------- Modes --------------
Servo Mode :  No, No, No, No
Current Mode :  No, No, No, No
Electromagnetic Brake Enable :  No, No, No, No
Brake status :
#1 : 0 ENGAGED
#2 : 0 ENGAGED
#3 : 0 ENGAGED
#4 : 0 ENGAGED
Homing status : 0, 0, 0, 0
```

- `Brake status`は、モータごとのブレーキの状態を、番号とともに表します。0 ENGAGED、1 RELEASING、2 RELEASED、3 STOPPING、4 ENGAGING、5 FREEです。[ブレーキの状態](../guides/electromagnetic-brake.md#states)をご覧ください。`Current Mode`は電流モードのあるボード（STEP400）に、ブレーキの行はブレーキ出力のあるボードに出ます。
- `Homing status`: [`/homingStatus`](../reference/automatically-sent-messages.md#homingstatus)の番号です。

## 設定（`c`） {#config}

`c`で、使用中の設定が分かります。設定ファイルの内容ではありません。DIPスイッチと、起動後にOSCメッセージで変えた内容が反映された、ボードが今使っている設定です。たとえば、カードなしで起動したときの先頭は次のようになります。

```
============== Configurations ==============
-------------- Config file --------------
SD config file open succeeded : No
SD config file parse succeeded : No
configTargetProduct : ---
Config and product match : No
configName : Default
config version : -1.0 [CONFIG_VERSION_NOTLOADED]
-------------- Network --------------
My Ip from Config : 10.0.0.100
isMyIpAddId : Yes
Dest Ip : 10.0.0.10
...
```

表示される項目は、設定ファイルの項目です。[設定項目一覧](../connections/configuration-items.md)をご覧ください。「from Config」と付いたアドレスとポートは、保存された設定の値で、IDを加算する前の値です。

## テスト動作（`t`） {#test-motion}

`t`で、すべてのモータが25600ステップだけ正転します。200ステップのモータを1/128マイクロステップで動かしたときの、1回転です。今は始められないモータ（たとえば、ブレーキが有効で移行が終わっていないモータや、サーボモードのモータ）は、動きません。

## このポートはOSCフレームも受け付ける {#osc-frames}

ファームウェアv2.4.0からは、同じポートが、1文字コマンドのほかに、SLIPフレームのOSCメッセージも受け付けます。フレームは、バイト`0xC0`の次に`/`が続くところから始まるので、シリアルモニタでコマンドを入力しているときに、フレームとして扱われることはありません。自分でクライアントを作成する場合の説明は、[USBシリアルでのOSC](../guides/osc-over-usb-serial.md)にあります。

**ファームウェアv2.3.0以前に、このようなバイトを送信しないでください。** ボードは受信したバイトをすべて1文字コマンドとして処理するため、`R`ならボードが再起動し、`t`ならモータが動きます。ボードがフレームを受け付けるかどうかは、`G`か`T`の返信の`board`にある`oscSerial`で分かります（下をご覧ください）。フレームを受け付けるボードにだけ`oscSerial`があり、値は1以上です。

## 設定のコマンド {#commands}

これらのコマンドは、[ブラウザ設定ツール](../connections/browser-config-tool.md)が使います。ふつうのシリアルターミナルからも送信できます。

| コマンド | 説明 |
| --- | --- |
| `G` | 保存された設定を、1行のJSONで出力する |
| `T` | ボードとモータの状態を、1行のJSONで出力する |
| `{...}` | 設定のJSONオブジェクトをカードに保存する。再起動のあとに有効になる |
| `F<path>` | 次の再起動まで、以降の保存の保存先を変える |
| `R` | ボードを再起動する |
| `p` | 処理時間の統計を出力して、リセットする |

- **`G`**: `board`（製品、モータの数、ファームウェアのバージョン、設定ファイル名、v2.4.0からは`oscSerial`）と、保存された設定の各セクションです。保存された設定は、`/saveConfig`が書く、ボード内にある設定のコピーです（[使用中の値と保存された値](../connections/how-settings-work.md#saved-values)）。起動時に読み込んだ値、OSCコマンドで変えた値、`{`で保存した値が入っていて、ファームウェアが自分で変えた値は入っていません。v2.3.0より前は、`G`は使用中の設定を出力していました。
- **`T`**: `board`には、製品、MCU（`mcu`）、リセットの原因（`resetCause`と、MCUの`resetCauseRaw`）、ファームウェアのバージョン、`oscSerial`（v2.4.0から。整数で、[USBシリアルでのOSC](../guides/osc-over-usb-serial.md#check)のレベル。v2.4.0では1。v2.4.0より前は、このキーがありません）、IPアドレス、ID、リンク、送信先のMACアドレス（`destMac`、6つの数。ブロードキャストのあとは255が6つ）、`arpPending`（送信先のMACアドレスを解決中かどうか）、カードと設定の状態が入っています。`motors`の各要素には、位置、速度、状態、スイッチの状態などが入っています。`ocd`と`stall`は、ドライバの状態を最後に読み出したとき（数ms前）のフラグです。これらの通知が無効でも入ります。v2.3.0より前は、常にfalseでした。`resetCause`の意味は[`/booted`](../reference/automatically-sent-messages.md#booted)にあります。
- **`{...}`**: 下の[`{`による設定の保存](#save-json)をご覧ください。
- **`F<path>`**: v2.3.0からは、ボードが起動時に読み込む名前だけを受け付けます。`/config.txt`か、ルートフォルダにあって名前が`.`で始まらない`*.json`ファイルで、63バイトまで、`"`と`\`を含まないものです。`{"result":"ok","configFilename":"/my.json"}`を返します。それ以外の名前には`{"result":"error","message":"Filename must be /config.txt or /*.json (not starting with '.'), at most 63 bytes"}`を返し、保存先は変わりません。[`F<path>`で決めた名前](../connections/microsd-card.md#f-path)をご覧ください。
- **`R`**: 最初に`{"result":"ok","message":"Rebooting..."}`を返します。ボードは、少なくとも50ms待ちます。次に、ブレーキが有効で、まだ保持されていない状態で回転しているモータを停止し、そのブレーキを保持状態にして、移行時間（最大1s）を待ってから、再起動します。[再起動、ウォッチドッグ、CPU動作異常](../guides/electromagnetic-brake.md#restart)をご覧ください。
- **`p`**: ループと処理の時間（最大、平均、回数。単位はマイクロ秒）と、送信と、送信先のMACアドレスの解決のカウンタ（`udpSendFailed`、`udpSendDropped`、`arpResolve`、`arpProbe`など）です。v2.4.0からは、時間の項目に`serialReceive`（USBシリアルのフレームを処理して、返信するまでの時間）と`serialSend`（USBシリアルへフレームを送信する時間）が追加されました。`serialDropped`は、ホストがデータを読み込まなかったために破棄したフレームの数です。[MACアドレスの解決](../guides/communication-and-messages.md#arp)をご覧ください。

### `{`による設定の保存 {#save-json}

ボードに`{`に続けてJSONオブジェクト（設定ファイルと同じ形）を送信すると、設定をカードに保存します。ボードは、値を設定のコピーに入れて、カードに書き込みます。**動いているボードでは何も変わりません。値は、再起動（`R`）のあとに有効になります。** v2.3.0より前は、多くの値がすぐに有効になっていました。[変更が有効になるとき](../connections/how-settings-work.md#when)をご覧ください。

- オブジェクトにないセクションと項目は、保存された値のままです。`information`からは、`configName`だけを読み込みます。
- 値は、設定ファイルと同じように検査されます。範囲外の値は範囲内に制限され、型の違う値は無視されます（[範囲外の値と型の違う値](../connections/microsd-card.md#values-out-of-range)）。古いキー`goUnitlTimeout`も読み込みます（v2.3.0から）。
- 文字列の中（たとえば`configName`）の`{`や`}`で、オブジェクトは終わりません（v2.3.0から。以前は、そこで途切れていました）。
- **送信する前に、モータを停止してください。** 保存の間、ボードは何も処理しません（[保存の間](../connections/how-settings-work.md#saving)をご覧ください）。

返信は1行のJSONです。保存できたときは、次のとおりです。

```
{"result":"ok","message":"Saved to SD. Reboot (send 'R') to apply."}
```

範囲内に制限した値や無視した値があるときは、返信に`warnings`が付きます。文字列は状態表示`s`と同じです（24個まで。それより多いときは`"and <n> more"`）。文字列でない設定名は`information.configName: not a string, ignored`と表示されます。たとえば次のとおりです（ファームウェアのソースから組み立てた例）。

```
{"result":"ok","message":"Saved to SD. Reboot (send 'R') to apply.","warnings":["currentMode.TVAL_RUN[0]: out of range, clamped"]}
```

失敗したときは`{"result":"error","message":"..."}`を返し、カードも保存された設定も、**何も変わりません**。

| `message` | 意味 |
| --- | --- |
| `JSON parse failed` | オブジェクトを解析できない。v2.3.0からは何も保存しない。以前は`network`のセクションだけを検査していた |
| `No SD card`、`SD open failed` | カードに書き込めない（[エラー](../connections/microsd-card.md#errors)） |
| `Timeout` | 10s以内にオブジェクトが終わらなかった |
| `Buffer overflow` | オブジェクトが4095バイトより長い |
| `Out of memory` | オブジェクトを受け取るメモリを確保できなかった |
