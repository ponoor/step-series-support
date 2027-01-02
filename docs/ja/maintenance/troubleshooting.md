---
title: トラブルシューティング
---

# トラブルシューティング

症状ごとに、原因と対処を示します。各項目から、その内容を説明しているページにリンクしています。症状がここにないときは、USBケーブルをつないで、[ボードの状態](usb-serial-diagnosis.md#status)を確認してください。

## 通信 {#communication}

### 返信や位置レポートが届かない {#no-reply}

コマンドは実行されるのに、返信が届かないことがあります。次の点を確認してください。

- **`/setDestIp`を送信していない。** ボードは、[`/setDestIp`](../reference/system-settings.md#setdestip)を受け取るまで、PCにメッセージを送信しません（ブロードキャストの`/booted`と、`canSendMsgBeforeDestIp`の設定がオンのときを除きます）。[送信先と`/setDestIp`](../guides/communication-and-messages.md#setdestip)をご覧ください。
- **`/destIp`が返ってこない。** ボードは、返信する前に送信先のMACアドレスを解決しますが、失敗することがあります。`/setDestIp`を送信し直してください。[MACアドレスの解決](../guides/communication-and-messages.md#arp)をご覧ください。
- **IPアドレス、サブネット、ポートが違う。** ボードとPCは、同じネットワークにある必要があります。DIPスイッチのIDは、IPアドレスと送信ポートに加算されるので、PCは、IDを加算したポートで受信する必要があります。結果が範囲を超えるときは、ボードはIDを加算せず、USBシリアルに警告を表示します。[ネットワークとDIPスイッチ](../connections/network-and-dip-switch.md#adding-id)をご覧ください。
- **PCのファイアウォールがメッセージを遮断している。**
- ボードにUSBで`s`を送信し、`Ethernet link status`、`isDestIpSet`、`Destination Ip`を確認してください（[Ethernet](usb-serial-diagnosis.md#status-ethernet)）。
- **ボードを再起動した直後である**（実機で見られた現象）。再起動の約0.1s後に送信した`/setDestIp`は、無視されることがあります。少し待ってから送信し直してください。再起動の後の最初のOSCコマンドには、ボードがMACアドレスを解決している間、返信がないことがあります（[MACアドレスの解決](../guides/communication-and-messages.md#arp)をご覧ください）。もう一度送信してください。
- **ボードが設定を保存している。** ボードが保存している間（約0.1sから0.7s）に届いたOSCメッセージは失われます。[保存の間](../connections/how-settings-work.md#saving)をご覧ください。
- **設定を保存した。** 次の項目をご覧ください。

### PCを替えたら返信が届かなくなった（ファームウェアv2.1.0まで） {#pc-replaced}

v2.1.0までのファームウェアでは、同じIPアドレスの別のPC（または別のネットワークアダプタ）に替えると、ボードは古いPCのMACアドレスに送信し続けます。コマンドは実行されますが、返信もレポートも届かず、`/setDestIp`を送信しても直りません。ボードを再起動するか、別のIPアドレスから先に`/setDestIp`を送信してから、元のIPアドレスで送信し直してください。

v2.2.0からは、新しいPCから`/setDestIp`を送信します。古いPCの最後のパケットから、1.5s以上あけてください。[`/setDestIp`を送信するとき](../guides/communication-and-messages.md#when)をご覧ください。

### 設定を保存したら返信が停止した、または最初から送信してくる（ファームウェアv2.2.0） {#after-save}

これはファームウェアv2.2.0だけで起き、v2.3.0で直っています。ファームウェアを更新してください（[ファームウェアの更新](firmware-update.md)）。v2.2.0では、設定`canSendMsgBeforeDestIp`は、「`/setDestIp`を受信したか」と同じ値です。

- `/setDestIp`を受信したあとに設定を保存する（`/saveConfig`、またはブラウザ設定ツールの**Save to SD**）と、保存したファイルに`true`が書き込まれます。次の起動から、ボードは`/setDestIp`を受信する前からメッセージを送信します。
- ブラウザ設定ツールで`false`を書き込むと、使用中の値も`false`になり、`/setDestIp`を送信し直すまで、ボードは返信を送信しません。

v2.2.0では、保存したあとに`/setDestIp`を送信し直し、保存したファイルの値を確認してください。v2.2.0で保存したファイルには、v2.3.0に更新したあとも`true`が残っていることがあります。ファイルの値を確認し、`/setDestIp`の前にボードが送信しないようにしたいときは、直してください。[`network.canSendMsgBeforeDestIp`](../connections/configuration-items.md#network-cansendmsgbeforedestip)をご覧ください。

## 設定とカード {#settings}

### 設定ファイルが読み込まれない {#config-not-read}

ボードは、ファイルを受け付けないと、初期値を使います。次の点を確認してください。

- **カードがexFATである。** 使えるのはFAT16とFAT32だけです。[カードの準備](../connections/microsd-card.md#card)をご覧ください。
- **起動したあとにカードを挿した。** ボードがカードを読み込むのは、起動するときだけです。ボードを再起動してください。
- **ファイルの名前や場所。** ボードが読み込むのは、ルートフォルダの`config.txt`と、最初の`*.json`（アルファベット順）だけです。`.`で始まるファイルとサブフォルダは無視され、パスは63文字までです。[ボードが読み込むファイル](../connections/microsd-card.md#files)をご覧ください。
- **`F<path>`で、ボードが読み込まない名前で保存した。** [`F<path>`で決めた名前](../connections/microsd-card.md#f-path)をご覧ください。
- **ファイルが有効でない。** `information.configVersion`のない`.json`ファイルや、JSONでないファイルは、適用されません。

ボードが何を読み込んだかは、[`/getConfigName`](../reference/system-settings.md#getconfigname)を送信するか、USBシリアルの状態の[microSD](usb-serial-diagnosis.md#status-microsd)で確認できます。

### 設定の保存に失敗する {#save-fails}

メッセージは`No SD card`と`SD open failed`です。原因は[エラー](../connections/microsd-card.md#errors)をご覧ください。

### ブラウザ設定ツールにつながらない {#tool-no-connect}

ChromeまたはEdgeと、データ通信ができるUSBケーブルを使い、シリアルポートの一覧を確認してください。ブラウザ設定ツールの[トラブルシューティング](../connections/browser-config-tool.md#troubleshooting)をご覧ください。

## 動作 {#motion}

### モータが動かない {#motor-not-moving}

- **USBだけをつないでいる。** USBでは、ドライバICに電源が入りません。モータの電源を入れてください。[接続](usb-serial-diagnosis.md#connection)をご覧ください。
- **コマンドに`/error/command`が返ってくる。** エラーが理由を示します。たとえば、`BrakeEngaged`（ブレーキが解放されていない）、`MotorNotHiZ`、`MotorNotStopped`、`InServoMode`です。[`/error/command`](../reference/automatically-sent-messages.md#error-command)と[エラー](../guides/communication-and-messages.md#errors)をご覧ください。動作を始める条件は[動作開始条件](../reference/index.md#motion-start-condition)に、ブレーキの場合は[電磁ブレーキ](../guides/electromagnetic-brake.md#commands)にあります。エラーが届かないときは、[`/reportError`](../reference/system-settings.md#reporterror)で`/error/command`と`/error/osc`の送信をオフにしていないか確認してください。
- **スイッチが動作を禁止している。** [スイッチによる動作の禁止](../guides/alarms-and-protection.md#switches)をご覧ください。
- **USBをつないだまま24Vを入れ直した（ファームウェアv2.4.0以前）。** ドライバの設定が電源投入時の値に戻っています。ボードをリセットしてください。ファームウェアv2.4.1以降は、ボードが設定し直し、`DriverReinitialized`を送信します。[USBをつないだまま24Vを入れ直したとき](../guides/alarms-and-protection.md#power-cycle)をご覧ください。
- **ドライバが自分で無励磁になった**（過電流、過熱、電源電圧の低下）。[ドライバが自分で無励磁になったとき](../guides/alarms-and-protection.md#hiz-by-itself)をご覧ください。

### Test runタブが開かない {#test-run}

- **ファームウェアがv2.4.0より古い。** タブに、ボードのファームウェアが古いと表示され、更新へのリンクも表示されます。ファームウェアを更新してください（[ファームウェアの更新](firmware-update.md#updating)）。ブラウザ設定ツールは、そのボードに何も送信しません。
- **ボードの返信に`oscSerial`がない。** ブラウザ設定ツールは、`T`か`G`の返信の`board.oscSerial`が1以上のときだけ、タブを開きます。シリアルモニタで、手で確認してください（[USBシリアルでのOSC](../guides/osc-over-usb-serial.md#check)）。
- **ブラウザがChromeでもEdgeでもない。** Web Serial APIが必要です。ブラウザ設定ツールの[トラブルシューティング](../connections/browser-config-tool.md#test-run-closed)をご覧ください。

### USBシリアルで動かしたモータが、約1sで自動的に停止する {#serial-stop}

USBシリアルのOSCメッセージで始めたモータは、ボードが有効なメッセージを1s受信しないとき、またはホストがポートを閉じたときに、ボードが`/softStop`と同じ処理で停止します。モータが動いている間は、約250msごとにボードにメッセージ（たとえば`/getVersion`）を送信してください。有効なフレームでないメッセージや、`{`と`F`のバイトは、メッセージとして数えません。UDPで動かしたモータは停止しません。[通信が途絶えた際のモータ自動停止](../guides/osc-over-usb-serial.md#stop)をご覧ください。

### 再起動すると原点復帰が逆の方向に動く（ファームウェアv2.1.0とv2.2.0） {#homing-direction}

ファームウェアv2.1.0とv2.2.0では、原点復帰の方向の正転（ファイルの`homingDirection`が`true`。`/saveConfig`とブラウザ設定ツールはこの形で書き込みます）が、次の起動で逆転方向として解釈されていました。[`/setHomingDirection`](../reference/homing.md#sethomingdirection)で設定した値は、再起動まで有効です。v2.3.0で直っているので、ファームウェアを更新してください。古いファームウェアでは、ファイルに`true`の代わりに`1`と書くか、起動のたびに`/setHomingDirection`を送信してください。

## ボードとファームウェア {#board}

### USBを抜くとSTEP400が再起動する {#usb-unplug}

Ethernetをつないだままでは、USBケーブルを抜くと、STEP400（R1）が再起動することがあります。ハードウェアの問題です。先にブレーキは保持状態になります。ケーブルを抜く前に、モータを停止してください。[STEP400](../hardware/step400.md#usb-unplug)をご覧ください。

### ファームウェアを書き込めない {#cannot-write}

RESETスイッチをダブルクリックして、ブートローダのモードにし、シリアルポートを選び直して、もう一度試してください。[ファームウェアを書き込むときの注意](compile-the-arduino-sketch.md#uploading)をご覧ください。

### 原因の分からない再起動をする {#unexpected-restart}

リセットの原因を見てください。[`/booted`](../reference/automatically-sent-messages.md#booted)の2番目の引数です（USBシリアルの`T`コマンドの`resetCause`でも分かります）。ウォッチドッグやCPU動作異常による再起動は、[再起動、ウォッチドッグ、CPU動作異常](../guides/electromagnetic-brake.md#restart)で説明しています。STEP400は、モータの突入電流で電源の電圧が下がったときにも、リセットされることがあります（[電源電圧](../connections/power-supply-and-motor.md#voltage)をご覧ください）。
