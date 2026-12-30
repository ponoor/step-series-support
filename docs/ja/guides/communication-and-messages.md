---
title: 通信とメッセージ
---

# 通信とメッセージ

このページでは、ボードがコンピュータとOSC（Open Sound Control）のメッセージをやり取りする仕組みを説明します。送信先をどう知るか、ボードが自分から何を送信するか、受け取った引数をどう扱うかです。

## 概要 {#overview}

ボードは、OSCメッセージをUDPのパケットとして受け取ります。ボードが送信するメッセージには2種類あります。[`/getVersion`](../reference/system-settings.md#getversion)のように、問い合わせるコマンドへの**返信**と、何かが起きたときや一定の間隔で、ボードが**自分から**送信するメッセージ（[`/busy`](../reference/automatically-sent-messages.md#busy)や[`/position`](../reference/automatically-sent-messages.md#position)など）です。どちらも、ボードが送信先として持っているIPアドレスとポートへ送信されます。

ボードのIPアドレス、ポート番号、DIPスイッチの設定は、[ネットワークとDIPスイッチ](../connections/network-and-dip-switch.md#network-settings)をご覧ください。ここには書き写していません。

## 送信先と`/setDestIp` {#setdestip}

### `/setDestIp`を送信するとき {#when}

ボードは、[`/setDestIp`](../reference/system-settings.md#setdestip)を受け取るまで、メッセージの送信先を知りません。このメッセージの送信元を、送信先として扱います。それまでは、ブロードキャストの[`/booted`](../reference/automatically-sent-messages.md#booted)を除いて、何も送信しません（[`network.canSendMsgBeforeDestIp`](../connections/configuration-items.md#network-cansendmsgbeforedestip)を設定すると、最初から[`network.destIp`](../connections/configuration-items.md#network-destip)へ送信します）。

`/setDestIp`は、次のときに送信してください。

- 接続を始めるとき
- ネットワークやコンピュータを替えたとき。同じIPアドレスの別のコンピュータやネットワークアダプタ、Wi-Fiと有線の切り替えなどです。コンピュータを替えるときは、前のコンピュータが最後に送信してから、1.5s以上空けてください。

`/setDestIp`を送信しないと、ボードは古いコンピュータのMACアドレスへ送信し続けます。コマンドは実行されますが、返信も通知も届きません（コンピュータと直結していて、リンクが切れてまた戻ったときは、ボードが自分で回復します。スイッチを経由しているときは回復しません）。

### MACアドレスの解決 {#arp}

新しいアドレスからの`/setDestIp`や、送信先からの最後のパケットから1.5s以上あとの`/setDestIp`で送信先を設定する（または変える）と、ボードは送信先のMACアドレスを調べます。1秒ごとに送信する死活監視のような`/setDestIp`では、調べる処理は始まりません。ボードはまず、ブロードキャストアドレスのUDPポート9（discard）に1バイトを1回送信します。続けて、送信先のポート9にすぐ1バイトを送信し、送信先がARPの要求に答えるか数秒が経つまで、150msごとに1バイトを送信し続けます。コンピュータは、このパケットのそれぞれにICMPのport unreachableを返すことがありますが、無害です。ファイアウォールのログに出ることがあります。

この解決を始める`/setDestIp`の返信[`/destIp`](../reference/system-settings.md#setdestip)は、解決が終わってから送信されます。有線では、コマンドの数ms後に返ります。**コンピュータがWi-Fiでつながっているときは、最大で数秒かかります。** [`/destIp`](../reference/system-settings.md#setdestip)が返らなければ、`/setDestIp`を送信し直してください。

MACアドレスを解決している間は、送信先へのメッセージは**破棄されます**。再送されることはなく、返信も通知も届きません。ブロードキャストの`/booted`は送信されます。解決が行われるのは、このような`/setDestIp`の後と、リンクが再び上がった後です。[`network.canSendMsgBeforeDestIp`](../connections/configuration-items.md#network-cansendmsgbeforedestip)を設定しているときは、起動後にも解決が行われます。

ARPの要求に答えない送信先を待っている間、ボードはOSCメッセージを処理できません。失敗したプローブ1回ごとに最大で約41ms、処理が停止し、プローブは150msごとに送信されます。有線のコンピュータは最初のプローブにすぐ答えますが、Wi-Fiのコンピュータは何回か必要なことが多く、解決の間に処理が何度も停止します。このため、電磁ブレーキの監視とサーボモードが乱れます。**`/setDestIp`は、モータを停止した状態で送信することをお勧めします。**

ARPに一度も答えない送信先（例えば誤った送信先のアドレス）への送信は失敗します。ボードはその送信先への送信を1s停止し、その間のメッセージを破棄します。1s後に、次のメッセージで再び試します。送信先からパケットが届くと、送信はすぐに再開します。

### 接続の監視 {#keepalive}

ボードが動いているかを確認するには、ボードに`/getVersion`など、返信のあるコマンドを送信してください。`/setDestIp`は使わないでください。

## 返信と、ボードが自分から送信するメッセージ {#messages}

- **返信**: 値を問い合わせるコマンド（`/get...`）には、メッセージで答えます。設定のコマンドにも返信があるものがあります。コマンドが何を返すかは、各コマンドのリファレンスに載せています。
- **変化の通知**: ボードは5msごとにドライバの状態を読み出し、状態が変わったときにメッセージを送信します。[`/busy`](../reference/automatically-sent-messages.md#busy)、[`/HiZ`](../reference/automatically-sent-messages.md#hiz)、[`/dir`](../reference/automatically-sent-messages.md#dir)、[`/motorStatus`](../reference/automatically-sent-messages.md#motorstatus)、[`/homeSw`](../reference/automatically-sent-messages.md#homesw)、[`/limitSw`](../reference/automatically-sent-messages.md#limitsw)、[`/swEvent`](../reference/automatically-sent-messages.md#swevent)、[`/uvlo`](../reference/automatically-sent-messages.md#uvlo)、[`/thermalStatus`](../reference/automatically-sent-messages.md#thermalstatus)、[`/overCurrent`](../reference/automatically-sent-messages.md#overcurrent)、[`/stall`](../reference/automatically-sent-messages.md#stall)などです。それぞれ、専用の`/enable...Report`コマンドで有効・無効にします。起動時にどれが有効かは、ボードの設定で決まります。状態は変化したときだけ送信されます。アラームについては、[アラームと保護](alarms-and-protection.md#timing)をご覧ください。
- **一定の間隔で送信する位置レポート**: [`/setPositionReportInterval`](../reference/motor-driver-settings.md#setpositionreportinterval)で、モータごとの[`/position`](../reference/automatically-sent-messages.md#position)を一定の間隔で送信します。[`/setPositionListReportInterval`](../reference/motor-driver-settings.md#setpositionlistreportinterval)では、全モータの位置を1つのメッセージ[`/positionList`](../reference/automatically-sent-messages.md#positionlist)で送信します。全モータの位置を短い間隔で取得するときは、位置リストのレポートを使ってください。モータごとのレポートよりも、ボードのCPUの負荷が大きく下がります。
- **[`/booted`](../reference/automatically-sent-messages.md#booted)**: ボードが起動したときに、ブロードキャストで送信します。リセットの原因が含まれます。

一覧は、[自動送信されるメッセージ](../reference/automatically-sent-messages.md)をご覧ください。

## ボードが受け取る引数 {#arguments}

ボードは、コマンドを適用する前に引数を検査します。検査に通らないときは、**何も適用されません**。

| 場合 | エラー |
| --- | --- |
| コマンドに必要な数より引数が少ない | [`/error/osc`](../reference/automatically-sent-messages.md#error-osc) `MissingArgument` |
| 型が違う引数（数値の代わりの文字列、NaNや無限大、`/setConfigName`に文字列以外、v2.3.0からは整数の引数に32ビット整数の範囲外の小数） | `/error/osc` `WrongDataType` |
| ボードにないモータID（ボードのモータでも255でもない値）、または0〜255の範囲外のモータID | [`/error/command`](../reference/automatically-sent-messages.md#error-command) `MotorIdNotMatch`（送信したモータIDつき） |
| コマンドの範囲外の値 | `/error/command` `ArgumentOutOfRange`（v2.3.0から）。モータID 255で送信したときは、モータごとに、そのモータのIDつきで1回送信される。[`/setPositionListReportInterval`](../reference/motor-driver-settings.md#setpositionlistreportinterval)は255で1回 |
| 512バイトを超えるパケット、または16個を超える引数 | `/error/osc` `OscSyntaxError` |

v2.2.0より前は、引数の不足や型違いは0として適用されていました。たとえば、`/setKval 1`は、そのモータのKVALをすべて0にしていました。v2.3.0より前は、範囲外の値に、`CommandIgnored`を返すコマンドと、最大値の次を0として数え直したり、ビットを切り捨てたりして適用するコマンド（たとえば`/setMicrostepMode 8`は1/128になった）がありました。[変更履歴](../maintenance/changelog.md#v2-3-0-arguments)をご覧ください。

- コマンドに必要な数を超える引数は無視されます。
- 範囲外の値を拒否せずに、制限したり、切り捨てたり（たとえば位置をドライバの22ビットに）するコマンドがあります。どれかは各コマンドのリファレンスに載せています。[共通の決まり: ボードへ送信するメッセージ](../reference/index.md#messages-to-the-board)もご覧ください。
- 整数と浮動小数点数は、受信時に相互に変換されます。**論理値は、整数の0か1で送信してください**（型タグ`i`）。STEPシリーズの仕様で、ボードも論理値をいつもこの形で送信します。ボードは、数値（0より大きい整数、または1.0以上の浮動小数点数が真）と、OSCの論理値True・Falseも受け付けます。
- OSCバンドルには対応していません。

## エラー {#errors}

エラーを通知するメッセージは2つあります。

- [`/error/osc`](../reference/automatically-sent-messages.md#error-osc): メッセージそのものが使えなかったとき。引数の不足、型違い、構文のエラー、ボードが知らないアドレス（`MessageNotMatch`）です。
- [`/error/command`](../reference/automatically-sent-messages.md#error-command): メッセージは理解できたが、コマンドを実行できなかった、または適用されなかったとき。モータの状態が許さない（`MotorNotHiZ`、`BrakeEngaged`、`InServoMode`など。そのほかにモータやドライバの状態が拒否したときは`CommandIgnored`）、値が範囲外（`ArgumentOutOfRange`）、モータIDがない、タイムアウトした、などです。

エラー名を文字列で比べているアプリケーションは、`ArgumentOutOfRange`（v2.3.0から）を扱う必要があります。以前は、これらの値の多くに`CommandIgnored`が返されていました。

[`/reportError`](../reference/system-settings.md#reporterror)を0にすると、ボードはどちらも送信しません。エラーの一覧は[自動送信されるメッセージ](../reference/automatically-sent-messages.md#error-command)に、コマンドごとのエラーは各コマンドのリファレンスに載せています。

## 診断 {#diagnosis}

USBシリアルポートで、送信先のMACアドレスなど、接続の詳しい状態を確認できます。[USBシリアル診断](../maintenance/usb-serial-diagnosis.md#status-ethernet)をご覧ください。

## 関連するコマンドと設定項目 {#related}

<!-- osc-related: system, /setPositionReportInterval, /setPositionListReportInterval -->
<!-- generated:begin osc-related system, /setPositionReportInterval, /setPositionListReportInterval -->
**関連するコマンド**

| コマンド | 引数 | 説明 |
| --- | --- | --- |
| [`/setDestIp`](../reference/system-settings.md#setdestip) | - | モータの状態に変化があったときに通知するメッセージや、問い合わせへ返信するメッセージなどの送信先IPアドレス（`destIp`）を指定します。このメッセージを送信したIPアドレスを`destIp`に設定します。このアドレスは保存されません。`/saveConfig`は、ファイルの`destIp`をそのまま残します。 |
| [`/getVersion`](../reference/system-settings.md#getversion) | - | 本体に書き込まれているファームウェアのバージョン情報を返します。 |
| [`/getConfigName`](../reference/system-settings.md#getconfigname) | - | `/configName`を返します。設定名、microSDカードを使えたか、設定ファイルを開けたか・解析できたか、設定ファイルのパスが含まれます。 |
| [`/reportError`](../reference/system-settings.md#reporterror) | (bool)enable | `/error/command`および`/error/osc`メッセージの自動送信の有効/無効を切り替えます。 |
| [`/setConfigName`](../reference/system-settings.md#setconfigname) | (string)configName | ボードに保存される設定名を設定します。設定を見分けるためにユーザが自由に編集できるラベルで、ディスク上のファイル名とは別のものです。 |
| [`/saveConfig`](../reference/system-settings.md#saveconfig) | - | 設定を、JSONファイルとしてmicroSDカードに保存します。保存先は、起動時に読み込んだファイルです。ファイルを読み込まなかったときは`/config.txt`です。USBシリアルの`F<path>`で、保存先のパスを変えられます。指定できるのは、ボードが起動時に読み込む名前だけです: `/config.txt`か、ルートフォルダにあって名前が`.`で始まらない`*.json`ファイル（63バ |
| [`/resetDevice`](../reference/system-settings.md#resetdevice) | - | ボード全体をリセットします。ボード上のRESETスイッチを押した場合と同じ動作です。 |
| [`/setPositionReportInterval`](../reference/motor-driver-settings.md#setpositionreportinterval) | (int)motorID (int)interval | 指定したモータの現在位置（`ABS_POS`）を指定間隔で自動送信します。0を指定すると無効化され、送信を停止します。 |
| [`/setPositionListReportInterval`](../reference/motor-driver-settings.md#setpositionlistreportinterval) | (int)interval | 全モータの現在位置（`ABS_POS`）をひとつのリストにまとめたメッセージを指定間隔で自動送信します。0を指定すると無効化され、送信を停止します。 |
<!-- generated:end osc-related system, /setPositionReportInterval, /setPositionListReportInterval -->

<!-- osc-settings: network -->
<!-- generated:begin osc-settings network -->
**関連する設定項目**

| キー | 名称 | コマンド |
| --- | --- | --- |
| [`network.myIp`](../connections/configuration-items.md#network-myip) | My IP address |  |
| [`network.isMyIpAddId`](../connections/configuration-items.md#network-ismyipaddid) | ID adds to my IP |  |
| [`network.destIp`](../connections/configuration-items.md#network-destip) | Destination IP | `/setDestIp` |
| [`network.dns`](../connections/configuration-items.md#network-dns) | DNS |  |
| [`network.gateway`](../connections/configuration-items.md#network-gateway) | Gateway |  |
| [`network.subnet`](../connections/configuration-items.md#network-subnet) | Subnet mask |  |
| [`network.inPort`](../connections/configuration-items.md#network-inport) | Incoming port |  |
| [`network.outPort`](../connections/configuration-items.md#network-outport) | Outgoing port |  |
| [`network.isOutPortAddId`](../connections/configuration-items.md#network-isoutportaddid) | ID adds to Outgoing port |  |
| [`network.mac`](../connections/configuration-items.md#network-mac) | MAC address |  |
| [`network.isMacAddId`](../connections/configuration-items.md#network-ismacaddid) | ID adds to MAC address |  |
| [`network.bootedMsgEnable`](../connections/configuration-items.md#network-bootedmsgenable) | Booted message enable |  |
| [`network.canSendMsgBeforeDestIp`](../connections/configuration-items.md#network-cansendmsgbeforedestip) | Allow OSC reply before /setDestIp |  |
| [`network.reportError`](../connections/configuration-items.md#network-reporterror) | Report errors | `/reportError` |
<!-- generated:end osc-settings network -->
