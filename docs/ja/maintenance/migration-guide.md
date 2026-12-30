---
title: 移行ガイド
---

# 移行ガイド

このページは、ファームウェアをv2.4.0に更新する場合のためのものです。各項目に、変更点、影響、対応策を書きました。詳しい説明は機能ガイドとリファレンスにあります。このページには要点と対処だけを書いています。変更点の全体は[ファームウェアの変更履歴](changelog.md#v2-4-0)をご覧ください。

- **v2.3.0**から: [v2.3.0から更新する場合](#from-v2-3-0)をお読みください。
- **v2.2.0**から: [v2.2.0から更新する場合](#from-v2-2-0)（v2.3.0の変更）を読み、続けて[v2.3.0から更新する場合](#from-v2-3-0)を読んでください。
- **v2.1.0**から: [v2.1.0から更新する場合](#from-v2-1-0)（v2.2.0の変更）を読み、続けて、このページのv2.2.0とv2.3.0の2つの節を読んでください。すべてが当てはまります。
- **v2.0.0**から: 先に[v2.0.0からの更新](#from-v2-0-0)を読み、それから上の3つの節を読んでください。

前のバージョンに戻す場合は、[v2.3.0に戻す](#downgrade-v2-3-0)と[v2.2.0に戻す](#downgrade-v2-2-0)と[v2.1.0に戻す](#downgrade)をご覧ください。

## v2.3.0から更新する場合 {#from-v2-3-0}

OSCのアドレス、設定ファイルの形式（`configVersion` 1.2）、ドライバライブラリ（v1.2.0）は、v2.3.0と同じです。**UDPのOSCクライアントには、何も変わりません。設定ファイルも変わりません。** 新しいのは、ボードがUSBシリアルでOSCメッセージを受信できることです。変更の一覧は[ファームウェアの変更履歴](changelog.md#v2-4-0)をご覧ください。

### チェックリスト {#checklist-v2-4-0}

- [ ] ブラウザ設定ツールの**Test run**タブと**Commands**タブを使いたい → ファームウェアをv2.4.0に更新し、ブラウザ設定ツールはv2.3.0を使ってください（[ファームウェアの更新](firmware-update.md#updating)）
- [ ] USBシリアルでOSCを送信するクライアントを作成する → [フレームと古いファームウェア](#serial-frames)
- [ ] USBシリアルポートで、テキストを送信したり受信したりするプログラムがある → [USBシリアルポートを使うプログラム](#serial-programs)

### フレームと古いファームウェア {#serial-frames}

**変更点：** ボードは、USBシリアルポートで、OSCメッセージをSLIPフレームとして受信します。[USBシリアルでのOSC](../guides/osc-over-usb-serial.md)をご覧ください。

**影響：** USBシリアルでフレームを送信するクライアントです。**ファームウェアv2.3.0以前は、ポートで受信したバイトをすべて1文字コマンドとして処理します。** そのため、フレームでボードが再起動（`R`）したり、モータが動いたり（`t`）することがあります。

**対応策：** フレームを送信する前に、`T`をボードに送信し、`board.oscSerial`があって1以上であることを確認してください（[フレームを送信する前にボードを確認する](../guides/osc-over-usb-serial.md#check)）。フレームで動かしたモータは、ボードが有効なフレームを1s受信しないと、`/softStop`と同じ処理で停止します。モータが動いている間は、約250msごとにボードにメッセージを送信してください（[通信が途絶えた際のモータ自動停止](../guides/osc-over-usb-serial.md#stop)）。USBシリアルからの`/setDestIp`に対して、ボードは`CommandIgnored`を返します。

### USBシリアルポートを使うプログラム {#serial-programs}

**変更点：** `G`と`T`の返信の`board`に`oscSerial`が入り、`p`の出力に3行（`serialReceive`、`serialSend`、`serialDropped`）が増えました。1文字コマンドは今までどおり動きます。バイト`0xC0`の次が`/`のときは、フレームの始まりになります。

**影響：** 診断コマンドの出力を読み込み、知らないキーや行を拒否するプログラムや、ポートにバイナリデータを送信するプログラムです。

**対応策：** 知らないキーや行があっても、そのまま読み飛ばしてください。フレームを送信するとき以外は、`0xC0`の次に`/`を続けて送信しないでください。

### v2.3.0に戻す {#downgrade-v2-3-0}

v2.3.0は、同じファイルを読み込み、同じドライバライブラリを使います。USBシリアルポートは、バイトを1文字コマンドとして処理する動作に戻り、ブラウザ設定ツールの**Test run**タブと**Commands**タブは使えなくなって、更新の案内が表示されます。戻す前に、フレームの送信をやめてください。

## v2.2.0から更新する場合 {#from-v2-2-0}

OSCのアドレス、設定ファイルの形式（`configVersion` 1.2）、ドライバライブラリ（v1.2.0）は、v2.2.0と同じです。変わったのは、`/saveConfig`と`{`が保存するものと値が有効になる時期、範囲外の値への応じ方、いくつかのコマンドです。変更点の全体は[ファームウェアの変更履歴](changelog.md#v2-3-0)をご覧ください。

### チェックリスト {#checklist-v2-3-0}

一覧を見て、当てはまる項目を読んでください。

**OSCクライアントを書いている場合:**

- [ ] エラー名を文字列で比べている、または`CommandIgnored`を待っている → [`ArgumentOutOfRange`](#argument-out-of-range)
- [ ] `/setMicrostepMode`、`/setOverCurrentThreshold`、`/setStallThreshold`、Rawの速度のコマンドに範囲外の値を送信している → [拒否されるようになった値](#newly-refused)
- [ ] 負の速度、またはレジスタの範囲を超える速度や加速度を送信している → [負の速度と制限される値](#negative-speeds)
- [ ] 整数の引数に小数を送信している → [整数の引数への大きな小数](#large-floats)
- [ ] `/setLowSpeedOptimizeThreshold`を送信している → [`/setLowSpeedOptimizeThreshold`の返信](#low-speed-optimize-reply)
- [ ] サーボモードでないかもしれないモータに`/enableServoMode 0`を送信している → [`/enableServoMode 0`](#servo-off)
- [ ] STEP400で`/setProhibitMotionOnLimitSw`をオンにしている → [STEP400のLIMITスイッチ](#limit-stop)

**設定を保存する、設定ファイルを作成する、microSDカードを使う場合:**

- [ ] サーボモード、ブレーキ、電流モード、`/setDestIp`の後で`/saveConfig`を使っている、または`G`で設定を読み出している → [設定のコピーと`/saveConfig`](#saved-copy)
- [ ] ブラウザ設定ツールや`{`で設定を書き込み、すぐに有効になることを前提にしている → [ブラウザ設定ツールと`{`は再起動で有効になる](#apply-after-restart)
- [ ] 設定ファイルを手で、または自作のプログラムで書いている → [範囲外の値と型の違う値](#config-clamped)
- [ ] USBシリアルの`F<filename>`を使っている → [`F`のファイル名](#f-filename)
- [ ] 設定の`homingDirection`が`true`である、または逆の方向に動く原点復帰を回避している → [`homingDirection`が正しく読まれる](#homing-direction-fixed)

**ファームウェアを自分でビルドする場合:** ライブラリと、環境`step400`、`step800`、`step100`、`step200`は変わりません。2つ以上のボードを選んだビルド（たとえば`boardsDef.h`と環境で違うボード）は、エラーで停止するようになりました。[ボードの選び方](#board-select)をご覧ください。新しい環境と独自のボードは[変更履歴](changelog.md#v2-3-0-added)にあります。

### 設定のコピーと`/saveConfig` {#saved-copy}

**変更点：** ボードは、使用中の値とは別に、保存する設定のコピーを持つようになりました。OSCの設定コマンドは両方を変えるので、OSCで設定した値は、これまでどおり`/saveConfig`で保存されます。ファームウェアが自分で変えた値は使用中の値だけを変え、保存されなくなりました。サーボモードが停止した通知、ブレーキの解放のために引き上げたKVAL_HOLD／TVAL_HOLD、電流モードが1/16に下げたマイクロステップ、`/setDestIp`で設定したアドレス（ファイルの`destIp`はそのまま）です。USBシリアルの`G`とブラウザ設定ツールの**Read from Board**が表示するのはコピーで、使用中の値ではありません。

**影響：** サーボモード、ブレーキ、`/setDestIp`の後で保存し、それらの値が保存されることを前提にしていた装置です。また、ボードが今使っている値を`G`で見ていた場合です。

**対応策：** 保存したい値は、`/saveConfig`の前に設定コマンド（たとえば`/enableBusyReport`、`/setKval`、`/setMicrostepMode`）で設定してください。送信先のアドレスを保存するには、ブラウザ設定ツールで`destIp`を書きます。使用中の値を取得するには、[`/getKval`](../reference/voltage-and-current-mode-settings.md#getkval)のような、OSCの取得コマンドを使います。詳しくは[使用中の値と保存された値](../connections/how-settings-work.md#saved-values)、[保存されるもの](../connections/how-settings-work.md#what-is-saved)をご覧ください。

### ブラウザ設定ツールと`{`は再起動で有効になる {#apply-after-restart}

**変更点：** ブラウザ設定ツールの**Save to SD**とUSBシリアルの`{`は、保存された設定とカードのファイルだけを変えます。動いているボードでは何も変わりません。`/getConfigName`が返す設定名も変わりません。ボードは、再起動してファイルを読んだときに値を適用します。v2.2.0では、多くの値がすぐに有効になり（たとえば`destIp`、通知、`electromagnetBrakeEnable`）、`/resetMotorDriver`は新しいモータの設定をドライバに書き込んでいました。カードがないとき、保存に失敗したときは、何も変わりません。読めないセクションがある`{`は`"result":"error"`を返し、何も保存しません（v2.2.0は`network`のセクションだけを検査していました）。

**影響：** ブラウザ設定ツールや`{`で設定を書き込み、再起動せずにボードを使い続ける場合です。`{`を送信してから`/resetMotorDriver`を送信するプログラムも当てはまります。

**対応策：** 保存した後でボードを再起動してください（ブラウザ設定ツールは再起動するかどうかを尋ねます。USBシリアルでは`R`を送信します）。`{`の返信を確認してください。詳しくは[変更が有効になるとき](../connections/how-settings-work.md#when)、[`{`による設定の保存](usb-serial-diagnosis.md#save-json)をご覧ください。

### 範囲外の値と型の違う値 {#config-clamped}

**変更点：** ボードは、設定ファイルと`{`のすべての値を検査します。項目の範囲の外の値は、範囲内に制限されます（OSCコマンドの範囲。たとえばTVALは64に、KVALは255に、負の値は0に）。v2.2.0では、ファイルの範囲外の値は最大値の次を0として数え直した値になり（65536は0）、TVALは127までの値がそのままドライバに書き込まれていました（STEP400で127なら約10A）。`{`は範囲外の値を無視していました。型の違う値は無視され、その項目は初期値（`{`では保存された値）のままになります。真偽値は`0`と`1`も、整数は小数部のない数（`16.0`）も受け付けます。

**影響：** 手で、または自作のプログラムで書いたファイルと、v2.2.0が黙って変えていた値のあるファイルです。

**対応策：** 値は[設定項目一覧](../connections/configuration-items.md)の範囲に収めてください。ファイルを書いた後は、USBシリアルの状態表示`s`（microSDの欄に、制限・無視した項目が出ます）、または`{`の返信の`warnings`を確認してください。詳しくは[範囲外の値と型の違う値](../connections/microsd-card.md#values-out-of-range)をご覧ください。

### `ArgumentOutOfRange` {#argument-out-of-range}

**変更点：** コマンドの範囲外の値には、新しいエラー`/error/command ArgumentOutOfRange motorID`を返します。モータID 255のときは、モータごとに1回送信します。`/setPositionReportInterval`、`/setPositionListReportInterval`（255で1回）、`/setDecayModeParam`、`/setGoUntilTimeout`、`/setReleaseSwTimeout`、`/setServoParam`、`/setElPos`、`/setBrakeTransitionDuration`、電流モードで1/16より細かい`/setMicrostepMode`では、`CommandIgnored`に代わって送信します。`CommandIgnored`は、モータやドライバの状態が拒否したコマンドに残ります。

**影響：** **エラー名を文字列で比べているクライアント**です。たとえば、範囲外の値をほかのエラーと区別している場合や、これらのコマンドの後で`CommandIgnored`を待っている場合は、新しい名前を認識できません。

**対応策：** これらのコマンドで`CommandIgnored`を扱っていたところで、`ArgumentOutOfRange`も扱ってください。知らないエラー名は、コマンドの失敗として扱ってください。詳しくは[エラー](../guides/communication-and-messages.md#errors)、[`/error/command`](../reference/automatically-sent-messages.md#error-command)をご覧ください。

### 拒否されるようになった値 {#newly-refused}

**変更点：** v2.2.0が最大値の次を0として数え直していた値、ビットを切り捨てていた値は、`ArgumentOutOfRange`で拒否され、何も適用されません。

- 0〜7の外の[`/setMicrostepMode`](../reference/motor-driver-settings.md#setmicrostepmode)（8以上は7として扱われていました）
- レジスタの範囲外の[`/setOverCurrentThreshold`](../reference/alarm-settings.md#setovercurrentthreshold)と[`/setStallThreshold`](../reference/alarm-settings.md#setstallthreshold)（`-1`は最大のしきい値になっていました）
- レジスタのビット幅の外の[`/setSpeedProfileRaw`](../reference/speed-profile.md#setspeedprofileraw)、`/setMaxSpeedRaw`、`/setMinSpeedRaw`、`/setFullstepSpeedRaw`、`/setAccRaw`、`/setDecRaw`の値

**影響：** こうした値を送信するクライアントです。たとえば、最大のしきい値にするために`-1`を送信している場合です。

**対応策：** 各コマンドのリファレンスにある範囲の値を送信してください。

### 負の速度と制限される値 {#negative-speeds}

**変更点：** [`/setMaxSpeed`](../reference/speed-profile.md#setmaxspeed)、[`/setMinSpeed`](../reference/speed-profile.md#setminspeed)、[`/setFullstepSpeed`](../reference/speed-profile.md#setfullstepspeed)、[`/setLowSpeedOptimizeThreshold`](../reference/motor-driver-settings.md#setlowspeedoptimizethreshold)、[`/setSpeedProfile`](../reference/speed-profile.md#setspeedprofile)の負の速度は、`ArgumentOutOfRange`で拒否されます。v2.2.0では最大の速度になっていました。レジスタの範囲を超える速度と、範囲外の[`/setAcc`](../reference/speed-profile.md#setacc)、[`/setDec`](../reference/speed-profile.md#setdec)、`/setSpeedProfile`の加速度は受け付け、範囲内に制限した値で使われ、保存されるようになりました。

**影響：** 負の速度を送信するクライアントです。

**対応策：** 0以上の速度を送信してください。最大の速度にするには、範囲の最大値を送信してください。

### 整数の引数への大きな小数 {#large-floats}

**変更点：** 整数の引数に送信した小数は、これまでどおり整数に変換されますが、32ビット整数の範囲外の小数は`/error/osc WrongDataType`で拒否されます。

**影響：** 整数の引数に、とても大きな小数（たとえば小数で計算した位置）を送信するクライアントです。

**対応策：** 32ビットの範囲の整数を送信してください。詳しくは[ボードが受け取る引数](../guides/communication-and-messages.md#arguments)をご覧ください。

### STEP400のLIMITスイッチ {#limit-stop}

**変更点：** [`/setProhibitMotionOnLimitSw`](../reference/alarm-settings.md#setprohibitmotiononlimitsw)がオンのとき、LIMITスイッチに向かって動いているモータは、スイッチがオンになると即停止します。リミットスイッチのモードが「user」のときも同じです。v2.2.0では次のコマンドを拒否するだけで、モータは動き続けていました。

**影響：** LIMITスイッチを使い、`/setProhibitMotionOnLimitSw`をオンにしているSTEP400の装置です。

**対応策：** LIMITスイッチで即停止することを前提にしてください。負荷に対して即停止が急すぎるときは、速度を下げてください。詳しくは[衝突防止の設定](../guides/homing-and-position.md#collision-prevention)をご覧ください。

### `/setLowSpeedOptimizeThreshold`の返信 {#low-speed-optimize-reply}

**変更点：** [`/setLowSpeedOptimizeThreshold`](../reference/motor-driver-settings.md#setlowspeedoptimizethreshold)は、`/getLowSpeedOptimizeThreshold`と同じ`/lowSpeedOptimizeThreshold`を返信します。以前は返信しませんでした。

**影響：** 予期しないメッセージをエラーとして扱うクライアントです。

**対応策：** 返信を受け付けてください。

### `/enableServoMode 0` {#servo-off}

**変更点：** サーボモードでないモータへの[`/enableServoMode`](../reference/servo-mode_reference.md#enableservomode) `0`は、何もしません。v2.2.0では、モータを停止し、`/homing`を取り消していました。

**影響：** `/enableServoMode 0`（または`/enableServoMode 255 0`）を停止のために送信しているクライアントです。

**対応策：** モータを停止するには`/softStop`か`/hardStop`を使ってください。詳しくは[サーボモード](../guides/servo-mode.md#toggling)をご覧ください。

### `F`のファイル名 {#f-filename}

**変更点：** USBシリアルの`F<filename>`は、ボードが起動時に読み込む名前だけを受け付けます。`/config.txt`、またはルートフォルダにある`.`で始まらない`*.json`のファイルで、63バイト以内、`"`と`\`を含まない名前です。ほかの名前には`"result":"error"`を返します。v2.2.0では受け付けるか途中で切っていて、その名前で保存したファイルは次の起動で読み込まれませんでした。

**影響：** `F`でほかの名前を設定しているプログラムです。

**対応策：** ボードが読み込む名前を使ってください。詳しくは[`F<path>`で決めた名前](../connections/microsd-card.md#f-path)をご覧ください。

### `homingDirection`が正しく読まれる {#homing-direction-fixed}

**変更点：** v2.1.0とv2.2.0は、設定ファイルの`homingDirection`の`true`（`/saveConfig`とブラウザ設定ツールが書き込む形）を初期値の逆転として解釈し、再起動の後は原点復帰が逆の方向に動いていました。v2.3.0は正転として解釈します。

**影響：** ファイルの`homingDirection`が`true`のボードと、逆の方向を回避していた装置（たとえば値や配線を変えていた場合）です。

**対応策：** 更新の後で原点復帰の方向を確認し、回避策を元に戻してください。詳しくは[トラブルシューティング](troubleshooting.md#homing-direction)をご覧ください。

### v2.2.0に戻す {#downgrade-v2-2-0}

v2.2.0は同じドライバライブラリ（v1.2.0）と同じ設定のバージョンを使うので、v2.3.0が保存したファイルを読めます。そのときは、v2.2.0の動作に戻ります。`homingDirection`の`true`は再び逆転として解釈され、ファイルの範囲外の値は最大値の次を0として数え直した値になり、`{`は多くの値をすぐに適用し、コマンドは`ArgumentOutOfRange`の代わりに`CommandIgnored`を返すか、一部の値を数え直したり下位のビットだけを使ったりして適用します。[v2.2.0の既知の問題](changelog.md#v2-2-0-known-issues)をご覧ください。

## v2.1.0から更新する場合 {#from-v2-1-0}

この節の項目は、v2.1.0からv2.2.0への変更です。OSCのアドレスは互換ですが、多くのコマンドの動作が変わっていて、v2.1.0で動いていたクライアントや装置の動きが変わることがあります。変更点の全体は[ファームウェアの変更履歴](changelog.md#v2-2-0)をご覧ください。これらの一部は、各項目に書いたとおり、v2.3.0で再び変わりました（たとえば、範囲外の値には`CommandIgnored`ではなく`ArgumentOutOfRange`を返します）。この節の後で、[v2.2.0から更新する場合](#from-v2-2-0)も読んでください。

### チェックリスト {#checklist}

一覧を見て、当てはまる項目を読んでください。そのあとで、[v2.3.0のチェックリスト](#checklist-v2-3-0)も見てください。

**OSCクライアント（ボードにコマンドを送信するソフトウェア）を書いている場合:**

- [ ] クライアントが`/booted`の引数の数を確認している → [`/booted`に引数が増えました](#booted)
- [ ] クライアントが`/uvlo`や`/lowSpeedOptimizeThreshold`を受信して処理している → [真偽値が整数で送信されます](#boolean-args)
- [ ] 引数が足りない、型が違う、範囲外の値になりうるコマンドを送信している → [誤ったコマンドが拒否されます](#rejected-args)
- [ ] モータが回転中、または励磁して位置を保っている間に、マイクロステップモード、スピードプロファイル、電圧モードか電流モード、減衰モードを変えている → [一部の状態でしか受け付けない設定](#register-states)
- [ ] KVAL、TVAL、スピードプロファイル、最小速度を読み出し直している → [getコマンドが返す値](#getters)
- [ ] Wi-Fiでボードと通信している、PCを替える、`/setDestIp`を死活監視に使っている → [`/setDestIp`と`/destIp`](#destip)
- [ ] `/getStatus`の返信を使っている、`/overCurrent`や`/stall`を数えている → [状態のフラグと通知](#status-reports)
- [ ] サーボモードを使っている → [サーボモード](#servo)
- [ ] `/setProhibitMotionOnHomeSw`や`/setProhibitMotionOnLimitSw`を`/goTo`、`/goHome`、`/goMark`と一緒に使っている → [スイッチの近くでの回転方向](#switch-direction)
- [ ] 1つのモータへの`/hardHiZ`、または`/goTo`の待機中の停止コマンドを送信している → [停止コマンド](#stop-commands)
- [ ] 位置レポートの間隔を32767より大きくしている → [位置レポートの間隔](#report-interval)

**設定ファイルを作成する、またはmicroSDカードを使う場合:**

- [ ] `/setAccRaw`などのRawコマンドを、`/saveConfig`や`/resetMotorDriver`と一緒に使っている → [Rawの設定が残ります](#raw-saved)
- [ ] 64GB以上のSDXCカード、またはMacでファイルをコピーしたカードを使っている → [exFATのカードと隠しファイル](#exfat)
- [ ] カードに無効な設定ファイルが入っていることがある → [無効なファイルが適用されません](#invalid-files)
- [ ] `myIp`や送信先ポートにIDを足している → [IDを足した場合のアドレスとポート](#id-limits)
- [ ] `goUnitlTimeout`を含むSTEP400の設定ファイルがある → [`goUnitlTimeout`](#go-until-timeout)
- [ ] STEP400の初期値のスルーレートを使っている → [STEP400のスルーレート](#slew-rate)
- [ ] ブラウザ設定ツールで設定を書き込んでいる → [ブラウザ設定ツールからの書き込み](#config-tool)

**電磁ブレーキを使っている場合:**

- [ ] ブレーキが有効なモータにコマンドを送信している → [コマンドと状態](#brake-commands)
- [ ] ブレーキと一緒に`homingAtStartup`やサーボモードを使っている → [コマンドと状態](#brake-commands)
- [ ] モータで負荷を支えている → [保持電流](#brake-hold-current)、[再起動、ウォッチドッグ、CPU動作異常](#brake-restart)、[負荷を支えられない時間](#brake-unsupported)

**ファームウェアを自分でビルドしている場合:**

- [ ] PlatformIOでビルドしている → [ボードの選び方](#board-select)
- [ ] Arduino IDEを使っている、またはライブラリを自分で管理している → [ライブラリ](#libraries)

### OSCクライアント {#osc-clients}

#### `/booted`に引数が増えました {#booted}

**変更点：** v2.1.0は`/booted myId`を送信していました。v2.2.0は`/booted myId resetCause`を送信します。`resetCause`は整数（`i`）です。

**影響：** `/booted`の引数の数を厳密に確認するクライアントと、知らないリセットの原因で停止してしまうクライアントです。

**対応策：** 引数2つを受け付けてください。`1`（電源投入）と`2`（電源電圧の低下）は、どちらも電源によるリセットとして扱ってください。SAMD21では、普通の電源投入でも`2`になることが多くあります。新しく加わった`6`（CPU動作異常）も受け付け、知らない番号は「その他」として扱ってください。番号の意味は変わらず、新しい番号は7、8、...として加わります。詳しくは[`/booted`](../reference/automatically-sent-messages.md#booted)をご覧ください。

#### 真偽値が整数で送信されます {#boolean-args}

**変更点：** `/uvlo`の通知（`/enableUvloReport`で有効にします）と、`/lowSpeedOptimizeThreshold`（`/getLowSpeedOptimizeThreshold`の返信）の3番目の引数は、OSCの型`T`と`F`で送信されていました。今は、STEPシリーズのほかの真偽値と同じ整数の`0`と`1`（型タグ`i`）です。`/getUvlo`の返信は、以前から整数でした。

**影響：** この2つのメッセージで`T`/`F`を期待しているクライアントです。

**対応策：** この2つの引数を、整数の0/1として解釈してください。真偽値を送信するときは、整数の0/1を送信してください。ボードが受け付けるのは、1.0以上の数、正の整数、`T`で、これは変わっていません。詳しくは[`/uvlo`](../reference/automatically-sent-messages.md#uvlo)をご覧ください。

#### 誤ったコマンドが拒否されます {#rejected-args}

**変更点：** v2.1.0は、足りない引数や違う型の引数を0として適用していました。`/setKval 1`はモータ1のKVALをすべて0にし、`/setSpeedProfile 1`は加速度、減速度、最大速度を0にし、位置の数が足りない`/setTargetPositionList`は、足りないモータを位置0に向かわせました。v2.2.0は、何かを適用する前にコマンドを検査します。

- 引数が足りない: `/error/osc MissingArgument`
- 型が違う引数（数値の代わりの文字列、NaN、無限大）: `/error/osc WrongDataType`
- コマンドの範囲の外の値: `/error/command CommandIgnored motorID`（`/setPositionListReportInterval`では`255`）。v2.3.0からは`ArgumentOutOfRange`です（[`ArgumentOutOfRange`](#argument-out-of-range)）
- 0〜255の外のモータID: 送信した値のまま`/error/command MotorIdNotMatch`（257と511は、1と255として解釈されていました）
- 512バイトを超えるパケット、17個以上の引数を持つメッセージ: `/error/osc OscSyntaxError`
- 拒否ではありませんが、アドレスパターンはファームウェア自身のパーサで照合するようになり、まれなケース（たとえば`{...}`のリストの後ろに文字が続く場合）では結果がv2.1.0と異なることがあります。

コマンドを拒否したときは、何も適用しません。余分な引数は今も無視します。このほか、`/goUntil`と`/goUntilRaw`は、HOMEスイッチがオンのとき`HomeSwActivating`を送信します。v2.1.0は`HomeSwActivated`という文字列を送信していました。

**影響：** 不完全なコマンドや型の違うコマンドを送信しているクライアント、以前の値に頼っているクライアント、特定のエラーの文字列を待つクライアント、範囲外の値でもコマンドが実行されると考えているクライアントです。

**対応策：** 型と範囲が正しい数で、引数のそろったコマンドを送信してください。`/error/osc`と`/error/command`を表示するか記録し、エラーの通知は有効にしておいてください（`/reportError 1`。`/reportError 0`では何も送信されませんが、コマンドは拒否されます）。エラーの文字列は`HomeSwActivating`で照合してください。範囲は各コマンドのリファレンスにあります。詳しくは[エラー](../guides/communication-and-messages.md#errors)と[ボードが受け取る引数](../guides/communication-and-messages.md#arguments)をご覧ください。

#### 一部の状態でしか受け付けない設定 {#register-states}

**変更点：** ドライバは、一部のレジスタを特定の状態でしか受け付けません。v2.1.0では、条件を満たさないset系のコマンドをドライバは無視しましたが、ファームウェアと保存される設定は新しい値を受け取ったため、レジスタと保存された値が食い違いました。v2.2.0は、コマンドを受けたときに状態を読み出し、状態に合わないモータにはエラーを返して何も適用しません。

- `/error/command MotorNotHiZ`: 出力が無励磁でなければなりません。`/setMicrostepMode`、`/setHomeSwMode`、`/setBemfParam`、`/setDecayModeParam`と、（STEP400の）`/setVoltageMode`、`/setCurrentMode`です。**励磁して位置を保っているモータは、無励磁ではありません。**
- `/error/command MotorNotStopped`: モータが停止中か無励磁でなければなりません。`/setAcc`、`/setDec`、`/setMinSpeed`、`/setSpeedProfile`、これらのRawコマンド、`/enableLowSpeedOptimize`、低速最適化が有効なときの`/setLowSpeedOptimizeThreshold`です。
- STEP400のモータが電流モードのときの`/setMicrostepMode`: 1/16より細かいステップモードには`CommandIgnored`を返します（v2.3.0からは`ArgumentOutOfRange`）。
- `/setVoltageMode`と`/setCurrentMode`は、ドライバが受け付けたときだけモードを変えます。そうでなければ`CommandIgnored`です。

255のときは、モータごとに判定します。その状態にあるモータは変更され、ほかのモータはエラーを返します。

**影響：** モータの回転中や、励磁して位置を保っている間にこれらの設定を変えるクライアントです。

**対応策：** MotorNotHiZのグループは、先に`/softHiZ`か`/hardHiZ`を送信してください。MotorNotStoppedのグループは、先にモータを停止してください（停止して位置を保っている状態は受け付けられます）。エラーを処理してください。詳しくは[エラー](../guides/communication-and-messages.md#errors)と、各コマンドのリファレンス（たとえば[`/setMicrostepMode`](../reference/motor-driver-settings.md#setmicrostepmode)）をご覧ください。

#### getコマンドが返す値 {#getters}

**変更点：**

- `/getKval`、`/getTval`、`/getTval_mA`（STEP400）は、レジスタではなく設定（`/setKval`と`/setTval`が設定し、`/saveConfig`が保存する値）を返します。`/setKval`が書き換えるのは電圧モードのKVALのレジスタだけ、`/setTval`が書き換えるのは電流モードのTVALのレジスタだけです。そのため、使っていないほうのモードのレジスタには、以前の値が残っています。ブレーキのあるモータでは、引き上げられたKVAL_HOLD（TVAL_HOLD）を返します。STEP800は変わりません。
- `/getSpeedProfile`が返す加速度と減速度は、同じ動きでもv2.1.0より約4.9%小さくなります。データシートと一致するようになりました。`/setAcc`、`/setDec`、`/setSpeedProfile`は最も近いレジスタの値に丸めるので、書き込まれる値が1LSBずれることがあります。
- `/getMinSpeed`は、低速最適化が有効なモータには、1つのモータでも`255`でも`0.0`を返します。
- `/getDir 255`は回転方向を返します（以前は無励磁の状態を返していました）。
- STEP400: 最大速度0は1として書き込まれます。

**影響：** 設定した値と読み出した値を比べるクライアントや、これらの値を表示するクライアントです。

**対応策：** 数値を厳密に比べず、丸めを許してください。`/getSpeedProfile`が返す加速度を、値が適用されたかの確認に使わないでください。実際の動きが4.9%変わるのではなく、返される値が変わるだけです。詳しくは[`/getKval`](../reference/voltage-and-current-mode-settings.md#getkval)と[`/getSpeedProfile`](../reference/speed-profile.md#getspeedprofile)をご覧ください。

#### `/setDestIp`と`/destIp` {#destip}

**変更点：** `/setDestIp`が送信先のMACアドレスの解決を始めるとき（最初の`/setDestIp`、今の送信先と別のアドレスからの`/setDestIp`、送信先からの最後のパケットから1.5s以上あとの`/setDestIp`）は、アドレスが解決されてから返信`/destIp`を送信します。有線では数ms、Wi-Fiでは数秒までかかります。解決の間は、送信先へのメッセージ（返信、レポートと通知、エラー）は、後で送信されるのではなく捨てられます。ブロードキャストの`/booted`は送信されます。そのかわり、同じIPアドレスの別の機器に替えたクライアントは、新しい機器から`/setDestIp`を送れば使えるようになりました。同じ解決は、起動時、IDの変更の後、リンクの復帰のときにも行われます。ARPに一度も答えない送信先があると、送信は1s停止し、その間のメッセージは捨てられます。

**影響：** 短いタイムアウトで`/destIp`を待つクライアント、Wi-Fiのクライアント、1秒ごとに死活監視として`/setDestIp`を送信するクライアント、PCやネットワークアダプタを替える装置です。

**対応策：** `/destIp`を数秒待ち、来なければ`/setDestIp`を送信し直してください。`/setDestIp`は、接続を始めるときと、ネットワークやPCを替えたとき（前のものの最後のパケットから1.5s以上あと）に送信してください。Wi-Fiでの解決は、ボードの処理を最大約41msずつ停止することがあるので、モータを停止しているときに送信してください。ボードが動いているかは、`/setDestIp`ではなく、`/getVersion`のように返信のあるコマンドで確認してください。詳しくは[送信先と`/setDestIp`](../guides/communication-and-messages.md#setdestip)と[`/setDestIp`](../reference/system-settings.md#setdestip)をご覧ください。

#### 状態のフラグと通知 {#status-reports}

**変更点：**

- `/getStatus`と`/getStatusList`は、ドライバのラッチされたフラグ（OCD、ストールのフラグ、UVLO、SW_EVN）を消さなくなりました。フラグを消すのは、ファームウェアの状態のポーリング（5msごと）だけです。`/getStatus`の直後に続けて`/getStatus`を送信すると、前の返信で見えたフラグが、また見えることがあります。
- `/setStallThreshold`は保存される値も変えるので、`/saveConfig`と`/resetMotorDriver`がその値を使います。
- `/overCurrent`と`/stall`は、状態が始まったときにすぐ送信され、続く間は、モータごと・種類ごとに最短200ms間隔で送信されます。以前は、状態を読み出すたびに送信されていました。
- 状態を10msではなく5msごとに読み出すので、状態の通知（`/busy`、`/HiZ`、`/homeSw`など）は最大5ms早く届きます。変化したときだけ送信される点は同じです。

**影響：** `/getStatus`でフラグを消しているクライアントや、`/overCurrent`と`/stall`のメッセージの数を、状態が続いた長さの目安にしているクライアントです。

**対応策：** フラグを消すために`/getStatus`に頼らないでください。メッセージの数ではなく、メッセージの間隔（最短200ms）を使ってください。詳しくは[通知のタイミング](../guides/alarms-and-protection.md#timing)をご覧ください。

#### サーボモード {#servo}

**変更点：** 更新周期は10msから5msになりました（位置レポートが有効なときに約7〜13msの間で揺れることもなくなりました）。積分と微分の項は周期で換算するので、同じ`kP`、`kI`、`kD`でほぼ同じ応答になるように作られていますが、応答が変わることがあります。サーボモードを有効にすると、積分と前回の誤差が消えます。サーボモード中のモータへの`/goUntil`、`/goUntilRaw`、`/releaseSw`は`InServoMode`を返し、何もしません。ドライバが自分で無励磁になったとき（過電流、過熱、UVLO）は、サーボモードが解除され、`ServoModeCancelledOnHiZ`が送信されます。再開は`/enableServoMode 1`です（今の位置が目標になります）。ブレーキが有効なときは、[コマンドと状態](#brake-commands)も見てください。

**影響：** サーボモードを使うすべての場合です。特に、過電流の遮断の後もサーボモードが続くと考えているクライアントが影響を受けます。

**対応策：** サーボモードの応答を確認し、必要ならゲインを調整し直してください（[制御パラメータの決定方法](../guides/servo-mode.md#tuning)）。`ServoModeCancelledOnHiZ`を処理してください。詳しくは[サーボモード](../guides/servo-mode.md)と[ドライバが自分で無励磁になったとき](../guides/alarms-and-protection.md#hiz-by-itself)をご覧ください。

#### スイッチの近くでの回転方向 {#switch-direction}

**変更点：** `/goTo`、`/goHome`、`/goMark`、`/combine/goTo`は、HOMEスイッチまたはLIMITスイッチで動作を禁止しているとき（`/setProhibitMotionOnHomeSw`、`/setProhibitMotionOnLimitSw`）の回転方向を正しく判定します。v2.1.0では、目標が2048ステップより近いと向きが逆になり（スイッチから離れる短い移動が`HomeSwActivating`か`LimitSwActivating`で拒否され、スイッチへ向かう短い移動が始まりました）、2^21ステップを超えるとまた誤っていました。今は、ドライバと同じ最短の向きです。

**影響：** これらの設定を、スイッチの近くで`/goTo`などと一緒に使っている装置です。特に短い移動で、v2.1.0と動きが異なることがあります。

**対応策：** スイッチの近くの動作を、もう一度試してください。以前の向きに合わせて作った回避策は、もう要りません。詳しくは[スイッチによる動作の禁止](../guides/alarms-and-protection.md#switches)をご覧ください。

#### 停止コマンド {#stop-commands}

**変更点：**

- 1つのモータへの`/hardHiZ`は、即停止して無励磁にする前に、減速停止を送信しなくなりました。1つのモータ、`255`、`/combine/hardHiZ`は同じ動作になります。ブレーキが有効で解放されているときは、ブレーキを保持状態にする前にモータを即停止します。
- `/goUntilRaw 255`は、1つのモータへの`/goUntilRaw`と同じように、速度をレジスタの値として解釈します（以前はステップ/sでした）。
- `/softStop`、`/hardStop`、`/softHiZ`、`/hardHiZ`、`/enableServoMode`、`/resetMotorDriver`は、ブレーキが無効なモータでも、待機中の動作を取り消します（v2.3.0からは、`/enableServoMode 0`はサーボモードのモータだけ。[`/enableServoMode 0`](#servo-off)をご覧ください）。BUSYフラグを待つ`/goTo`、`/goToDir`、`/goHome`、`/goMark`、原点復帰、サーボモードです。以前は、停止したモータが後から再び動き出すことがありました。また、取り消した原点復帰のタイムアウトが即停止を送信し、無励磁にしたモータを励磁してしまうことがありました。受け付けられた動作コマンドは、待っている`/goTo`も取り消します。
- 自動の即停止（`/setProhibitMotionOnHomeSw`によるHOMEスイッチ、LIMITスイッチ、サーボモード中のスイッチのイベント、`/goUntil`と`/releaseSw`のタイムアウト）は、ドライバが無励磁のモータには送信されません。

**影響：** 停止コマンドを送信した後で、先に送信した`/goTo`が後から始まることに頼っているクライアントや、即停止で無励磁のモータを励磁することに頼っているクライアントです。

**対応策：** 停止コマンドの後は、動作コマンドを送信し直してください。モータを励磁するときは、停止ではなく動作コマンドを使ってください。詳しくは[停止の種類](../guides/speed-profile-and-motions.md#stops)をご覧ください。

#### 位置レポートの間隔 {#report-interval}

**変更点：** `/setPositionReportInterval`と`/setPositionListReportInterval`の間隔は0〜65535msです。v2.1.0は32768以上を負の値として解釈し、レポートを無効にしていました。65535を超える値には`CommandIgnored`を返します（v2.3.0からは`ArgumentOutOfRange`）。負の間隔は今もレポートを無効にします。1つのモータへの`/setPositionReportInterval`は、保存されている位置リストレポートの間隔も消します。

**影響：** 32768ms以上の間隔を設定するクライアントです。

**対応策：** 65535までの値を使ってください（0や負の値でレポートを無効にするのは、以前と同じです）。詳しくは[`/setPositionReportInterval`](../reference/motor-driver-settings.md#setpositionreportinterval)をご覧ください。

### 設定ファイルとmicroSDカード {#config-files}

#### Rawの設定が残ります {#raw-saved}

**変更点：** `/setSpeedProfileRaw`、`/setMaxSpeedRaw`、`/setMinSpeedRaw`、`/setFullstepSpeedRaw`、`/setAccRaw`、`/setDecRaw`は、`/saveConfig`が保存し`/resetMotorDriver`が再び適用する設定（故障の後のリセットも含みます）も変えるようになりました。v2.1.0ではレジスタだけを変えていたので、リセットや保存された設定で、以前の値に戻りました。残る値は、同じRawの値に換算し直せる値なので、`/getMinSpeed`や`/getFullstepSpeed`の値と、レジスタの刻みの半分だけずれることがあります。`/setMinSpeedRaw`はビット12を無視します（低速最適化を有効にしてしまうためです）。v2.3.0からは、ビット12のある値は`ArgumentOutOfRange`で拒否されます。

**影響：** Rawコマンドを`/saveConfig`と一緒に使っている装置や、リセットで以前の値に戻ることを前提にしていた装置です。

**対応策：** たいていは何も要りません。Rawの設定はリセットの後も残り、保存されます。リセットでRawの設定を取り消すことに頼っていたなら、以前の値を送信し直してください。詳しくは[`/setAccRaw`](../reference/speed-profile.md#setaccraw)と[保存されるもの](../connections/how-settings-work.md#what-is-saved)をご覧ください。

#### 無効なファイルが適用されません {#invalid-files}

**変更点：** 受け付けられなかった設定ファイルの値は、適用されなくなりました。v2.1.0では、`information.configVersion`のない最初の`.json`ファイルや、途中で解析に失敗した`config.txt`は、`/getConfigName`の返信で読み込めなかったと分かっても、その値（または失敗までの値）が使われていました。今は、カードがないときと同じように、初期値が使われます。優先順位は同じで、`config.txt`、続いてアルファベット順で最初の`.json`ファイルです。そのファイルが無効なら、探索は終わり、初期値になります。

**影響：** 無効なファイルが入っているカードと、Macでコピーしたカード（次の項目）です。

**対応策：** 起動したら、`/getConfigName`（openとparseの引数）かUSBシリアルの`s`で確認してください。設定ファイルを有効にするか、無効なファイルを取り除いてください。詳しくは[ボードが読み込むファイル](../connections/microsd-card.md#files)をご覧ください。

#### exFATのカードと隠しファイル {#exfat}

**変更点：**

- 名前が`.`で始まるファイルは、設定ファイルの候補にしません。MacはFATのカードにコピーするファイルごとに、隠しファイル`._name.json`を書き込みます。v2.1.0では、これが先頭に並び、JSONではないため、後ろにある有効な`.json`ファイルがすべて見つからなくなりました。
- exFATのカード（SDXCの64GB以上は既定でexFAT）は`No SD card`として扱い、中身には触れません。v2.1.0のArduino IDEのビルドは、exFATのカードに保存するとき、設定ファイルを削除していました。

**影響：** SDXCカードを使う場合と、Macでコピーしたカードを使う場合です。

**対応策：** カードをFAT16かFAT32でフォーマットしてください（64GB以上はFAT32。macOSのディスクユーティリティでは「MS-DOS（FAT）」）。詳しくは[カードの準備](../connections/microsd-card.md#card)をご覧ください。

#### 保存と一時ファイル {#saving}

**変更点：** `/saveConfig`やブラウザ設定ツールで設定を保存すると、同じフォルダの隠しファイル`.<name>.tmp`に設定を書き込み、書き込み終えて閉じてから、保存先のファイルを置き換えます。保存に失敗しても（カードやルートフォルダがいっぱい、書き込みエラー）、古いファイルは残り、`SD open failed`を返します。保存先は、起動時に読み込んだファイルです（読んでいなければ`/config.txt`）。古いファイルを削除してから新しいファイルの名前を変えるまでの間に電源が切れると、一時ファイルだけが残り、起動時に回復する処理はありません。

**影響：** 設定を保存するすべての場合です。失敗した後のカードに`.tmp`ファイルが見えることがありますが、読み込まれません。

**対応策：** 保存中に電源を切らないでください。`.tmp`ファイルだけが残ったときは、設定ファイルの名前に変えてください。詳しくは[カードへの保存](../connections/microsd-card.md#saving)をご覧ください。

#### IDを足した場合のアドレスとポート {#id-limits}

**変更点：** `isMyIpAddId`のとき、`myIp`の最後の数にIDを足した値は254までです（既定の10.0.0.100ではID 154まで）。超えると、IDを足さず、設定のアドレスを使い、USBシリアルに警告を表示します。v2.1.0は、ブロードキャストアドレス（.255）になったり、数え直された値（.0〜.99）になったりしていました。`isOutPortAddId`の送信先ポートも、65535を超えると同じです。

**影響：** 多数のボードを使い、IDが上限に達する装置です。

**対応策：** 足した値が上限に収まるように、`myIp`とIDを選んでください。詳しくは[ネットワークとDIPスイッチ](../connections/network-and-dip-switch.md)をご覧ください。

#### `goUnitlTimeout` {#go-until-timeout}

**変更点：** STEP400の設定ファイルのテンプレートには、かつてキー`goUnitlTimeout`（綴りの誤り）がありました。v2.0.0は`goUntilTimeout`しか読み込まないので、綴りの誤ったキーの値は無視され、初期値（10000ms）が使われました。v2.1.0とv2.2.0は、`goUntilTimeout`を読み込み、なければ`goUnitlTimeout`を読み込みます（起動時にファイルを読み込むとき。ブラウザ設定ツールの書き込みは`goUntilTimeout`だけを読み込みます。v2.3.0からは`goUnitlTimeout`も読み込みます）。従って、v2.1.0からv2.2.0では何も変わりません。

**影響：** 10000以外の値の`goUnitlTimeout`を含むファイルを、v2.0.0から新しいファームウェアに移す場合です。その値が使われるようになります。

**対応策：** 値を確認して、キーを`goUntilTimeout`に直してください。詳しくは[`driverSettings.goUntilTimeout`](../connections/configuration-items.md#driversettings-gountiltimeout)をご覧ください。

#### STEP400のスルーレート {#slew-rate}

**変更点：** 初期値であるスルーレートの値5（980V/µs）は、v2.1.0では誤った値（64mAと2375ns）がドライバに書き込まれていて、980V/µsより遅いスイッチングになっていました。v2.2.0はデータシートのとおり（96mA、375ns）に書き込みます。初期設定のままのボードでは、スイッチングが以前より速くなります。0〜4の値は変わりません。STEP800は影響を受けません。

**影響：** 初期値のスルーレートを使うSTEP400です。

**対応策：** 実機でドライバの温度と電磁ノイズ（EMI）を確認してください。必要なら、`driverSettings.slewRate`をより小さい値にしてください。詳しくは[`driverSettings.slewRate`](../connections/configuration-items.md#driversettings-slewrate)をご覧ください。

#### ブラウザ設定ツールからの書き込み {#config-tool}

**変更点：** ブラウザ設定ツールで設定を書き込む（USBシリアルの`{`コマンド）と、ボードの処理が短い間停止します。これは以前と同じです（約0.1〜0.3s、カードを挿して最初の保存は最大約0.7s。実測）。ブレーキの設定の変更は、`/enableElectromagnetBrake`の規則（[コマンドと状態](#brake-commands)）で判定され、励磁されているモータでは適用されず、警告が表示されます。受け取ったIPアドレス、ポート、MACアドレスは、IDを足さずに保存されるので、IDを変えた後でIDが2回足されることはなくなり、次の再起動で反映されます。v2.3.0からは、ブラウザ設定ツールが書き込んだ値は、再起動するまで有効になりません。[ブラウザ設定ツールと`{`は再起動で有効になる](#apply-after-restart)をご覧ください。

**影響：** モータが動いている間に設定を書き込む場合です。

**対応策：** 書き込む前にモータを停止してください。v2.2.0の[`canSendMsgBeforeDestIp`の既知の問題](changelog.md#v2-2-0-known-issues)にも注意してください（v2.3.0で直りました）。詳しくは[ブラウザ設定ツール](../connections/browser-config-tool.md#saving)をご覧ください。

### 電磁ブレーキ {#brake}

この節は、ブレーキを有効にしたモータ（`/enableElectromagnetBrake`）のためのものです。ブレーキが無効なモータは、[停止コマンド](#stop-commands)を除いて影響を受けません。

#### コマンドと状態 {#brake-commands}

**変更点：** ブレーキは、6つの状態を持つ新しい状態機械に従います。`/getBrakeStatus`で取得できます。要点は次のとおりです。

- STEP800では、ブレーキの状態が変わるとすぐ、ブレーキ出力が変わります（コマンドの0.2〜0.3ms後。以前は10〜20ms後）。
- ブレーキが解放されているときの`/activate 1`は何もしません（以前は即停止を送信していました）。コマンドの後の状態の読み出しで、ドライバが励磁されているときだけブレーキを解放します。そうでなければブレーキは保持状態のままで、`BrakeReleaseFailed`を送信します。以前は、どんな場合も`brakeTransitionDuration`の後にブレーキを解放していました。
- 回転中のモータへの`/activate 0`は、減速し、停止したらブレーキを保持状態にします。`/softHiZ`と同じです。以前は、モータを停止せずにブレーキを保持状態にしていました。
- ブレーキが保持状態のとき、または`/free`の後は、`/softStop`、`/hardStop`、`/enableServoMode 0`は何もしません。ブレーキが解放されていないときの`/enableServoMode 1`と`/homing`は、`BrakeEngaged`を返して何もしません。
- `/softHiZ`か`/activate 0`のために減速している間（Stopping状態）に停止コマンドを受けると、ブレーキを保持状態にする予定が取り消され、状態はReleasedに戻ります。モータは励磁されたままです。最後に受けたコマンドが優先されます。ブレーキを保持状態にしたいときは、`/softHiZ`、`/activate 0`、`/hardHiZ`を送信し直してください。
- `/free`の後は、動作コマンドか`/activate 1`でモータが励磁され、Releasedに戻ります。
- `/resetMotorDriver`は、ブレーキが保持状態のとき、または`/free`の後にだけ受け付けます。`/enableElectromagnetBrake`は、ドライバが無励磁のときだけ設定を変えます。そうでなければ`CommandIgnored`です。
- ドライバが自分で無励磁になると、次の状態の読み出しでブレーキを保持状態にし、`BrakeEngagedOnHiZ`を送信します。
- `/softHiZ`か`/activate 0`のための減速中の`/activate 1`や動作コマンドは、保持状態にする予定を取り消します（以前は`/activate 1`が即停止を送信しました）。
- 起動時の原点復帰（`homingAtStartup`）は、先にブレーキを解放し、解放が終わってから原点復帰を始めます。
- ブレーキの時間は5msの刻みで数えます。解放は、`brakeTransitionDuration`の0〜5ms後になります。

**影響：** ブレーキを有効にしたモータを制御するクライアントです。

**対応策：** 開始には`/activate 1`を使い（動作コマンドを送信する前に、`/getBrakeStatus`で状態が2、Releasedになったことを確認します）、停止には`/softHiZ`か`/activate 0`を使い、`BrakeEngaged`、`BrakeReleaseFailed`、`BrakeEngagedOnHiZ`を処理してください。`/activate`の以前の動作に頼らないでください。詳しくは[コマンドとブレーキ](../guides/electromagnetic-brake.md#commands)の表、[ブレーキの状態](../guides/electromagnetic-brake.md#states)、[ブレーキを保持状態にする途中での停止](../guides/electromagnetic-brake.md#stopping)をご覧ください。

#### 保持電流 {#brake-hold-current}

**変更点：** ブレーキのあるモータが再び励磁されるたびに、KVAL_HOLD（電流モードではTVAL_HOLD）がKVAL_RUN（TVAL_RUN）の半分以上に引き上げられます。`/activate 1`では以前からで、今は`/free`の後も同じです。`/getKval`は引き上げられた値を返します。

**影響：** ブレーキを解放した状態で負荷を支えるモータです。

**対応策：** 保持電流がモータと負荷に合っているか確認してください。詳しくは[保持電流](../guides/electromagnetic-brake.md#hold-current)をご覧ください。

#### 再起動、ウォッチドッグ、CPU動作異常 {#brake-restart}

**変更点：** ボードは、再起動する前にブレーキを保持状態にします。`/resetDevice`とUSBシリアルの`R`は、回転中のモータを即停止し、ブレーキを保持状態にして、`brakeTransitionDuration`の最大値（最大1s）を待ちます。ボードの処理が停止したことをウォッチドッグが検出する（最後のウォッチドッグのリセットから約250ms後）と、先にすべてのブレーキを保持状態にし、`brakeTransitionDuration`の最大値（最大1s）の後に、`resetCause`4で再起動します。v2.1.0は、処理が停止してから約62.5ms後に再起動しました。CPU動作異常のときは、すべてのブレーキをすぐに保持状態にし、`resetCause`6で再起動します。

**影響：** 再起動が速くなければならない装置や、再起動を監視する装置です。

**対応策：** 再起動に最大1s長くかかると考えてください。ウォッチドッグ自体は、ブレーキの有無によらず、処理が停止してから約250ms後に働きます（v2.1.0は約62.5ms）。これより長くボードを停止するコマンドは再起動を起こしますが、知られているものはありません。詳しくは[再起動、ウォッチドッグ、CPU動作異常](../guides/electromagnetic-brake.md#restart)をご覧ください。

#### 負荷を支えられない時間 {#brake-unsupported}

**変更点：** ファームウェアではこの時間をなくせませんが、v2.2.0は`setup()`で、より早くブレーキ出力を保持状態にします。STEP800では、電源を入れてから最大約2s、リセットや電源電圧の低下の後は約0.6s、すべてのブレーキが解放されたままです。EMB-STEP400を接続したSTEP400は、リセットのときもブレーキがすぐに保持状態になります。それでも、軸が固定されるのは、ブレーキが機械的にロックしてからで、数十msかかります。

**影響：** モータで負荷を吊るす装置、特にSTEP800です。

**対応策：** ブレーキの電源は、モータと同じ電源から取るか、モータの電源と一緒に切れる電源にしてください。モータの電源だけが先に切れる状態は避けてください。再起動の後と、モータが無励磁になった後は、原点復帰をやり直してください。詳しくは[負荷を支えられない時間](../guides/electromagnetic-brake.md#unsupported)と[使い方の注意](../guides/electromagnetic-brake.md#usage)をご覧ください。

### ファームウェアを自分でビルドしている場合 {#building}

#### ボードの選び方 {#board-select}

**変更点：** v2.1.0までは、`src/boardsDef.h`の1行のコメントを外してボードを選んでいました。v2.2.0のPlatformIOでは、`platformio.ini`の環境（`step400`、`step800`、`step100`、`step200`）で選びます。Arduino IDEは今も`boardsDef.h`を使います。

**影響：** PlatformIOでビルドするすべての場合です。

**対応策：** `boardsDef.h`のボードの行は、すべてコメントアウトのままにしてください。両方でボードを指定しないでください（v2.3.0では、違うボードを選ぶとビルドがエラーで停止します）。環境は、`pio run -e step800 -t upload`か、`platformio.ini`の`default_envs`で選びます。以前の環境`zeroUSB`は残っていて、STEP400をビルドします。詳しくは[ボードの選び方](compile-the-arduino-sketch.md#select-board)をご覧ください。

#### ライブラリ {#libraries}

**変更点：** ファームウェアには、ドライバライブラリの**1.2.0以上**（Ponoor PowerSTEP01 Library、Ponoor L6470 Library）が必要です。v2.1.0以前は1.1.xを使います。Ethernet 2.0.2以上、SdFat 2.2.3以上（v2.1.0と同じ）、ArduinoJson 7.4.1以上（7.x）も必要です。CNMAT OSCライブラリとAdafruit SleepyDogライブラリは、不要になりました。PlatformIO RegistryのL6470 Libraryは今も1.0.0なので、ドライバライブラリをRegistryから入れないでください。

**影響：** ファームウェアをビルドするすべての場合で、主にArduino IDEを使う場合です。

**対応策：** ライブラリマネージャでドライバライブラリを更新し（PlatformIOはGitHubのv1.2.0のタグから取得します）、使わなくなった2つのライブラリを外してください。詳しくは[ライブラリ](compile-the-arduino-sketch.md#libraries)をご覧ください。

## v2.0.0からの更新 {#from-v2-0-0}

v2.1.0で加わったものは次のとおりです。読んだうえで、このページの各項目を確認してください。

- **設定ファイル**: v2.0.0のものと互換です。古いテンプレートから作成したSTEP400のファイルには、綴りの誤ったキー`goUnitlTimeout`が入っていることがあります。v2.0.0はその値を無視し、v2.1.0以降は使います。[`goUnitlTimeout`](#go-until-timeout)をご覧ください。
- **microSDカード**: ファームウェアは先に`config.txt`を読み込み、次にアルファベット順で最初の`.json`ファイルを読み込みます。長いファイル名が使えます。`/saveConfig`とブラウザ設定ツールは、使用中の設定をカードに保存します（v2.3.0からは設定のコピー。[設定のコピーと`/saveConfig`](#saved-copy)をご覧ください）。[microSDカードでの設定](../connections/microsd-card.md)をご覧ください。
- **新しいメッセージ**: `/setConfigName`、`/saveConfig`、`/getConfigName`の返信の5番目の引数`configFilename`です。`/configName`の引数の数を厳密に確認するクライアントは、5つを受け付けるようにしてください。
- **ビルド**: SDライブラリはSdFatです。Arduino IDE用のスケッチのフォルダはリポジトリから削除され、各リリースのアセットの`step-series-universal-firmware.zip`がArduino IDE用のスケッチです。[ファームウェアを自分でビルドしている場合](#building)をご覧ください。

## v2.1.0に戻す {#downgrade}

v2.2.0またはv2.3.0からv2.1.0に戻すには、v2.1.0をドライバライブラリ**1.1.x**でビルドして書き込みます。ライブラリ1.2.0はv2.2.0とv2.3.0用です。PlatformIOやライブラリマネージャが1.1.xを入れることを確認してください。v2.1.0の`platformio.ini`の`^1.1.0`は、より新しいバージョンに解決されることがあります（[ライブラリ](#libraries)をご覧ください）。

- **設定ファイル**: v2.2.0とv2.3.0が保存した設定は、v2.1.0と同じキーと同じ適用可能な設定のバージョンを持つので、v2.1.0で読めます。Rawの設定は、通常の設定と同じキーに保存されます。
- **`.tmp`ファイル**: 保存の失敗で残った`.tmp`ファイルは、v2.1.0でも設定ファイルの候補にはなりません。
- **隠しファイル**（`._name.json`）: Macでコピーしたカードの隠しファイルは、v2.1.0では再び候補になり、有効な`.json`ファイルを見えなくすることがあります。削除するか、`config.txt`を使ってください。また、v2.1.0の無効なファイルの扱い（[無効なファイルが適用されません](#invalid-files)）に戻ること、v2.1.0のArduino IDEのビルドではexFATのカードを使えないこと（ファイルが削除されることがあります）にも注意してください。
- **クライアント**: v2.2.0向けに書いたクライアントは、[ファームウェアの変更履歴](changelog.md#v2-2-0)と照らして確認してください。v2.1.0は、`resetCause`のない`/booted`を送信し、`/uvlo`と`/lowSpeedOptimizeThreshold`で`T`/`F`を送信し、足りない引数を0として適用します。
- **電磁ブレーキ**: v2.1.0では、コマンドと再起動の動作はv2.2.0より前のとおりです。[コマンドと状態](#brake-commands)と[再起動、ウォッチドッグ、CPU動作異常](#brake-restart)をご覧ください。
