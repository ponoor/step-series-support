---
title: ファームウェアの変更履歴
---

# ファームウェアの変更履歴

このページでは、ファームウェアの各バージョンの変更点のうち、OSCクライアントを書く場合、設定ファイルを作成する場合、ボードを使う場合、ファームウェアを自分でビルドする場合に関わるものを、話題ごとにまとめています。全文はリポジトリの[CHANGELOG](https://github.com/ponoor/step-series-universal-firmware/blob/main/CHANGELOG.md)に、各バージョンのリリースはGitHubの[Releases](https://github.com/ponoor/step-series-universal-firmware/releases)にあります。リリースにはArduinoスケッチのソースだけが付いていて、ビルド済みのバイナリファイルはありません。ファームウェアは自分でビルドしてください（[ファームウェアのコンパイル](compile-the-arduino-sketch.md)）。

## v2.4.1 {#v2-4-1}

2027-01-02公開。OSCのアドレスと設定ファイルの形式（`configVersion` 1.2）はv2.4.0と同じで、ドライバライブラリはv1.2.0のままです。

### 動作の変更 {#v2-4-1-behavior}

- **USBをつないだまま24Vを切って入れ直したときに、ボードがドライバを設定し直します。** v2.4.0までは、ドライバが電源投入時の値に戻ったままになり（たとえば過電流の閾値が初期値になる）、ボードをリセットするまで、モータを動かすと過電流などが起きることがありました。
    - UVLOを検出すると、サーボモード、原点復帰の途中、実行待ちの動作を取り消し、モータを動かすコマンドを`CommandIgnored`で拒否します。UVLOの間、無励磁、過電流、過熱などの誤った通知は送信されません。
    - UVLOが終わると、ボードはドライバを確認し、電源投入時の値に戻っていれば、ボードが持っている値（OSCで変更した値を含む）を書き込みます。モータは無励磁のままで、動作は再開しません。
    - 現在位置、MARK、EL_POSは0に戻ります。ボードは、モータごとに[`/error/command DriverReinitialized`](../reference/automatically-sent-messages.md#error-command)を送信します。クライアントは位置を設定し直してください。
    - 短い電圧低下でレジスタが保たれたときは、動作を取り消すだけで、位置は保たれ、`DriverReinitialized`は送信されません。
    - [USBをつないだまま24Vを入れ直したとき](../guides/alarms-and-protection.md#power-cycle)をご覧ください。
- 確認状況: STEP400とSTEP800で、24Vを約2s切って入れ直し、過電流の閾値が保たれ、位置が0になり、`DriverReinitialized`が届くことを確認しました。モータを接続して、サーボモード中と一定速の回転中にも確認しました（モータは動き出さず、そのあと正常に動きました）。0.1s以下の短い低下、原点復帰の途中、電磁ブレーキを有効にしたモータは、確認していません。

## v2.4.0 {#v2-4-0}

2026-12-29公開。OSCのアドレスと設定ファイルの形式（`configVersion` 1.2）はv2.3.0と同じで、ドライバライブラリはv1.2.0のままです。ボードが、USBシリアルでOSCメッセージを受信できるようになりました。**ファームウェアv2.3.0以前には、フレームを送信しないでください。そのバイトが診断コマンドとして実行されます。先に、`T`か`G`の返信の`oscSerial`を確認してください**（[USBシリアルでのOSC](../guides/osc-over-usb-serial.md#check)をご覧ください）。新しい機能を使わなければ、何も変わりません。

### 追加 {#v2-4-0-added}

- **USBシリアルでのOSC**: ボードは、USBシリアルポートで、OSCメッセージをSLIPフレーム（RFC 1055。メッセージの前後にEND）として受信します。診断の1文字コマンドと同じポートです。すべてのOSCコマンドが使え、ネットワークがなくても、`/setDestIp`の前でも使えます。[USBシリアルでのOSC](../guides/osc-over-usb-serial.md)をご覧ください。
    - フレームの始まりは、END（`0xC0`）の次が`/`のところだけです。バンドルは受け付けません。512バイトを超えるメッセージや、エスケープシーケンスの誤りに対して、ボードは`/error/osc OscSyntaxError`を返します。フレームの途中で1s間バイトが届かないと、ボードはそのフレームを破棄します。
    - フレームへの返信はUSBシリアルにだけ、UDPへの返信はUDPにだけ返ります。通知とアラームは、最後のフレームから3sの間、USBシリアルにも送信されます。
    - USBシリアルからの[`/setDestIp`](../reference/system-settings.md#setdestip)は、ボードの設定を何も変更せず、`/error/command CommandIgnored 255`を返します。
    - ボードは、ホストがデータを受信するのを待ちません。ホストが読み込まないと、フレームは破棄されます（`p`の`serialDropped`）。
    - **USBシリアルで動かしたモータは、ボードが有効なフレームを1s受信しないとき、またはホストがポートを閉じたとき（DTR）に、`/softStop`と同じ処理で停止します。** 動かし続けるには、たとえば`/getVersion`を約250msごとにボードに送信してください。`{`や`F`の後続の入力をボードが待っている間も同じです。microSDカードへの保存中はモータは停止せず、保存が終わると1sの計測が最初からやり直されます。最後にUDPで動かしたモータは停止しません。USBシリアルのフレームを一度も受信していなければ、何も起きません。
- USBシリアルの`G`と`T`: `board`の`oscSerial`（整数、`1`）が、ボードがこれらのフレームを受け付けることを示します。このインターフェースのレベルなので、等しいかどうかではなく、`oscSerial >= 1`で判定してください。`oscSerial`のないボードには、フレームを送信しないでください。
- USBシリアルの`p`: `serialReceive`、`serialSend`、`serialDropped`が追加されました。[USBシリアルポートによる診断](usb-serial-diagnosis.md#commands)をご覧ください。
- [ブラウザ設定ツール](../connections/browser-config-tool.md)v2.3.0は、この機能を**Test run**タブと**Commands**タブで使います。この2つには、ファームウェアv2.4.0以降が必要です。
- 確認状況: USBケーブルを抜いたときの停止（LANなし）は、STEP400で確認しました。モータは1s以内に停止し、ボードは再起動しませんでした。ホストがいなくなったときの停止は、ブレーキを有効にしたSTEP400で確認しました。STEP800では確認していません。ブラウザ設定ツールの動作は、macOSのGoogle Chromeで確認しました。USBシリアルのPythonの例は、実機ではなく、ボードの代わりに返信するプログラムで確認しました。

### 既知の問題 {#v2-4-0-known-issue}

- STEP400では、LANをつないだままUSBケーブルを抜くと、ボードが再起動することがあります（以前のバージョンと同じです）。[STEP400](../hardware/step400.md#usb-unplug)をご覧ください。

## v2.3.0 {#v2-3-0}

2026-12-16公開。OSCのアドレスと設定ファイルの形式（`configVersion` 1.2）はv2.2.0と同じで、ドライバライブラリv1.2.0も引き続き必要です。**`/saveConfig`と`{`が保存するもの、範囲外の値への応じ方が変わりました。v2.2.0から更新するときは、先に[移行ガイド](migration-guide.md#from-v2-2-0)をお読みください。**

### 動作の変更 {#v2-3-0-behavior}

#### 保存される設定 {#v2-3-0-saved}

- **ボードは、使用中の値とは別に、保存する設定のコピーを持つようになりました。** [`/saveConfig`](../reference/system-settings.md#saveconfig)とUSBシリアルのコマンド`{`は、このコピーに書き込みます。OSCの設定コマンドは両方を変えるので、OSCで設定した値は、これまでどおり`/saveConfig`で保存されます。ファームウェアが自分で変えた値は、保存されなくなりました。サーボモードが停止した通知、ブレーキの解放のために引き上げたKVAL_HOLD／TVAL_HOLD、電流モードが1/16に下げたマイクロステップ、[`/setDestIp`](../reference/system-settings.md#setdestip)で設定したアドレス（ファイルの`destIp`はそのまま）です。USBシリアルのコマンド`G`は、保存された設定を表示します。以前は使用中の値を表示していました。[使用中の値と保存された値](../connections/how-settings-work.md#saved-values)をご覧ください。
- **`{`は保存された設定だけを変え、ボードは再起動したときに適用します。**`{`の返信にも、その旨が含まれます。以前は、多くの値がすぐに有効になり（たとえば`destIp`、通知、`electromagnetBrakeEnable`）、`/resetMotorDriver`は新しいモータの設定をドライバに書き込んでいました。カードがないとき、保存に失敗したときは、`{`は何も変えません。ブラウザ設定ツールの**Save to SD**も同じです。[変更が有効になるとき](../connections/how-settings-work.md#when)をご覧ください。

#### 設定ファイルと`{` {#v2-3-0-config-file}

- **範囲外の値は、OSCコマンドの範囲内に制限されます**（たとえばTVALは64に、KVALは255に）。以前は、最大値の次を0として数え直した値になり（ファイル）、または無視されていました（`{`）。型の違う値は無視されます。真偽値は`0`と`1`も、整数は小数部のない数（`16.0`）も受け付けます。`{`の返信は、制限・無視した値を`warnings`に挙げます。カードのファイルについては、USBシリアルの状態表示`s`に表示されます。範囲は[設定項目一覧](../connections/configuration-items.md)にあります。[範囲外の値と型の違う値](../connections/microsd-card.md#values-out-of-range)をご覧ください。
- **`{`は、読めないセクションがあると`"result":"error"`を返し、何も保存しません。** 以前は、`network`のセクションだけを検査していました。[`{`による設定の保存](usb-serial-diagnosis.md#save-json)をご覧ください。
- **USBシリアルの`F<filename>`は、ボードが起動時に読み込む名前だけを受け付けます**。`/config.txt`、またはルートフォルダにある`.`で始まらない`*.json`のファイルで、63バイト以内、`"`と`\`を含まない名前です。ほかの名前には`"result":"error"`を返します。以前は受け付けるか途中で切っていて、保存したファイルは次の起動で読み込まれませんでした。[`F<path>`で決めた名前](../connections/microsd-card.md#f-path)をご覧ください。

#### 範囲外の値とエラー {#v2-3-0-arguments}

- **新しいエラー`/error/command ArgumentOutOfRange`** を、コマンドの範囲外の値に送信します。モータID 255のときは、モータごとに1回送信します。[`/setPositionReportInterval`](../reference/motor-driver-settings.md#setpositionreportinterval)、[`/setPositionListReportInterval`](../reference/motor-driver-settings.md#setpositionlistreportinterval)（モータIDは255のまま）、[`/setDecayModeParam`](../reference/voltage-and-current-mode-settings.md#setdecaymodeparam)、[`/setGoUntilTimeout`](../reference/homing.md#setgountiltimeout)、[`/setReleaseSwTimeout`](../reference/homing.md#setreleaseswtimeout)、[`/setServoParam`](../reference/servo-mode_reference.md#setservoparam)、[`/setElPos`](../reference/position-management.md#setelpos)、[`/setBrakeTransitionDuration`](../reference/brake.md#setbraketransitionduration)、電流モードで1/16より細かい[`/setMicrostepMode`](../reference/motor-driver-settings.md#setmicrostepmode)では、`CommandIgnored`に代わって送信します。`CommandIgnored`は、モータやドライバの状態が拒否したコマンドに残ります。**エラー名を文字列で比べているクライアントは、新しい名前を扱う必要があります。**[エラー](../guides/communication-and-messages.md#errors)をご覧ください。
- **最大値の次を0として数え直していた値、ビットを切り捨てていた値は、`ArgumentOutOfRange`で拒否されるようになりました**。0〜7の外の`/setMicrostepMode`（8以上は7として扱われていました）、レジスタの範囲外の[`/setOverCurrentThreshold`](../reference/alarm-settings.md#setovercurrentthreshold)と[`/setStallThreshold`](../reference/alarm-settings.md#setstallthreshold)（`-1`は最大のしきい値になっていました）、レジスタのビット幅の外のRawコマンド（[`/setSpeedProfileRaw`](../reference/speed-profile.md#setspeedprofileraw)、`/setMaxSpeedRaw`、`/setMinSpeedRaw`、`/setFullstepSpeedRaw`、`/setAccRaw`、`/setDecRaw`）の値です。
- **負の速度は`ArgumentOutOfRange`で拒否されます**。対象は[`/setMaxSpeed`](../reference/speed-profile.md#setmaxspeed)、[`/setMinSpeed`](../reference/speed-profile.md#setminspeed)、[`/setFullstepSpeed`](../reference/speed-profile.md#setfullstepspeed)、[`/setLowSpeedOptimizeThreshold`](../reference/motor-driver-settings.md#setlowspeedoptimizethreshold)、[`/setSpeedProfile`](../reference/speed-profile.md#setspeedprofile)で、以前は最大の速度になっていました。レジスタの範囲を超える速度と、範囲外の[`/setAcc`](../reference/speed-profile.md#setacc)、[`/setDec`](../reference/speed-profile.md#setdec)、`/setSpeedProfile`の加速度は、範囲内に制限した値で使われ、保存されます。
- **整数の引数に32ビット整数の範囲外の小数**を送信すると、[`/error/osc`](../reference/automatically-sent-messages.md#error-osc) `WrongDataType`で拒否されます。

#### コマンド {#v2-3-0-commands}

- **STEP400のLIMITスイッチ**: [`/setProhibitMotionOnLimitSw`](../reference/alarm-settings.md#setprohibitmotiononlimitsw)がオンのとき、LIMITスイッチに向かって動いているモータは、スイッチがオンになると即停止するようになりました。リミットスイッチのモードが「user」のときも同じです。以前は、次のコマンドを拒否するだけでした。[衝突防止の設定](../guides/homing-and-position.md#collision-prevention)をご覧ください。
- [`/setLowSpeedOptimizeThreshold`](../reference/motor-driver-settings.md#setlowspeedoptimizethreshold)は、取得コマンドと同じ`/lowSpeedOptimizeThreshold`を返信するようになりました。以前は返信しませんでした。
- サーボモードでないモータへの[`/enableServoMode`](../reference/servo-mode_reference.md#enableservomode) `0`は、何もしません。以前は、モータを停止し、`/homing`を取り消していました。[サーボモード](../guides/servo-mode.md#toggling)をご覧ください。

### 修正 {#v2-3-0-fixed}

- `homingDirection`の`true`（`/saveConfig`とブラウザ設定ツールが書き込む形）が、次の起動で初期値（逆転）として解釈され、原点復帰が逆の方向に動いていました（v2.1.0とv2.2.0）。[トラブルシューティング](troubleshooting.md#homing-direction)をご覧ください。
- `/setDestIp`の後で保存すると、カードに`canSendMsgBeforeDestIp`の`true`が書き込まれ、`false`を送信する`{`のあとは、次の`/setDestIp`まで返信が停止していました（[v2.2.0の既知の問題](#v2-2-0-known-issues)）。
- 設定ファイルや`{`の64を超えるTVALが、そのままドライバに書き込まれていました（127は約10A）。
- `{`も、設定ファイルと同じように、古いキー`goUnitlTimeout`を読み込みます。
- 文字列の中（たとえば`configName`）に`{`や`}`がある`{`は、そこで切れていました。
- USBシリアルの`T`: `ocd`と`stall`が常にfalseでした。最後に読み出したSTATUSレジスタ（数ms前）のフラグを表示するようになりました。レポートが無効でも同じです。
- 起動時に設定ファイルを読み込んでいないときの保存は、`configVersion`を`[-1, 0]`、`targetProduct`を`"---"`として書き込んでいました。ファームウェアの設定バージョンと製品名を書き込むようになりました（[v2.2.0の既知の問題](#v2-2-0-known-issues)）。
- [`/homing`](../reference/homing.md#homing)の途中の[`/goToDir`](../reference/motor-control.md#gotodir)、[`/goHome`](../reference/position-management.md#gohome)、[`/goMark`](../reference/position-management.md#gomark)は、`/goTo`と同じように、原点復帰を取り消すようになりました。以前は原点復帰の状態が残り、あとで即停止を伴う`GoUntilTimeout`が届いたり、スイッチから離れる動作が新しい動作を上書きしたりしていました。

### 追加 {#v2-3-0-added}

- **独自のボード**: ファームウェアのリポジトリの外で定義したボードを、`-D BOARD_CUSTOM`とヘッダ`board_custom.h`でビルドできます。製品のファームウェアは変わりません。[ファームウェアのコンパイル](compile-the-arduino-sketch.md#other-boards)をご覧ください。
- STEP400とSTEP800の試作ボードのためのPlatformIO環境を`platformio_prototypes.ini`に追加しました（初期状態では読み込まれません。保守・テストはしていません）。
- Arduino M0のためのPlatformIO環境`step100_m0`と`step200_m0`。ビルドだけを確認していて、実機では確認していません。[STEP100とSTEP200](compile-the-arduino-sketch.md#step100-200)をご覧ください。
- 複数のボードを選んだビルド（`boardsDef.h`または`-D`フラグ）は、そう伝えるエラーで停止します。

### 削除 {#v2-3-0-removed}

- `index.html`（設定用のページ）は、ファームウェアのリポジトリから削除しました。<https://ponoor.com/tools/step-config/>の[ブラウザ設定ツール](../connections/browser-config-tool.md)を使ってください。

### v2.2.0についての補足 {#v2-3-0-notes-2-2-0}

v2.2.0の記載に漏れていた、または誤っていた動作です。v2.3.0で変わったものではありません。

- `/softHiZ`や`/activate 0`の減速中（`/brakeStatus` 3）の`/softStop`、`/hardStop`、`/enableServoMode 0`は、保持状態への移行を取り消します。ブレーキは解放されたままで、コマンドが実行されます（最後のコマンドが優先）。`/hardHiZ`は、これまでどおりすぐに停止してブレーキを保持状態にします。（v2.3.0では、そこでの`/enableServoMode 0`は、モータがもうサーボモードでないので何もしません。[ブレーキを保持状態にする途中での停止](../guides/electromagnetic-brake.md#stopping)をご覧ください。）
- `/enableServoMode 1`は、BUSYを確認せずに即停止を送信します。動作中のモータは停止し、現在位置が目標になります。
- STEP800: ブレーキ出力は、電源投入後に最大約2s、リセット後に約0.6s、解放されたままです（v2.2.0の記載では約250msと0.5sでした）。[負荷を支えられない時間](../guides/electromagnetic-brake.md#unsupported)をご覧ください。
- 1000msを超える`brakeTransitionDuration`: 再起動（`/resetDevice`、`R`、ウォッチドッグ、CPU動作異常）の前の待ちは1000msで打ち切られるので、ブレーキが設定した時間を経る前にドライバが無励磁になります。

## v2.2.0 {#v2-2-0}

2026-10-20公開。OSCのアドレスはv2.1.0と互換ですが、多くのコマンドの動作が変わり、一部のコマンドはエラーを返すようになりました。**v2.1.0から更新するときは、先に[移行ガイド](migration-guide.md#from-v2-1-0)をお読みください。** ファームウェアにはドライバライブラリv1.2.0が必要です（[ビルドとライブラリ](#v2-2-0-build)）。

### 動作の変更 {#v2-2-0-behavior}

#### 引数の検査とエラー {#v2-2-0-arguments}

- **コマンドを適用する前に引数を検査します**（すべてのコマンド）。引数が足りないと`/error/osc MissingArgument`、型が違う引数（数値の代わりの文字列、NaN、無限大、文字列以外を送信した`/setConfigName`）には`/error/osc WrongDataType`を返し、どちらも何も適用しません。以前は、足りない引数や違う型の引数を0として適用していました（`/setKval 1`はそのモータのKVALをすべて0にしました）。余分な引数は今も無視します。0〜255の外のモータIDには`MotorIdNotMatch`を返し、エラーのモータIDには送信した値が入ります。[エラー](../guides/communication-and-messages.md#errors)と[`/error/osc`](../reference/automatically-sent-messages.md#error-osc)をご覧ください。
- **コマンドの範囲の外の値は拒否します**。`/error/command CommandIgnored`を返し、何も適用しません。対象は、65535を超える[`/setPositionReportInterval`](../reference/motor-driver-settings.md#setpositionreportinterval)と[`/setPositionListReportInterval`](../reference/motor-driver-settings.md#setpositionlistreportinterval)（以前は32768以上が負の値として解釈され、レポートが無効になっていました）、0未満の[`/setGoUntilTimeout`](../reference/homing.md#setgountiltimeout)と[`/setReleaseSwTimeout`](../reference/homing.md#setreleaseswtimeout)（以前は約49日になっていました）、フルステップが0〜3の外またはマイクロステップが0〜127の外の[`/setElPos`](../reference/position-management.md#setelpos)、負のゲインの[`/setServoParam`](../reference/servo-mode_reference.md#setservoparam)、0〜65535の外の[`/setBrakeTransitionDuration`](../reference/brake.md#setbraketransitionduration)、そして[`/setDecayModeParam`](../reference/voltage-and-current-mode-settings.md#setdecaymodeparam)（STEP400）の127を超えるTON_MINとTOFF_MINです。
- **512バイトを超えるパケットと、17個以上の引数を持つメッセージ**には、`/error/osc OscSyntaxError`を返します。
- **ドライバが一部の状態でしか受け付けないレジスタ。** このレジスタに書き込むコマンドは、その状態にないモータには`/error/command MotorNotHiZ`または`MotorNotStopped`を返し、何も適用しません。たとえば[`/setMicrostepMode`](../reference/motor-driver-settings.md#setmicrostepmode)は出力が無励磁のとき、[`/setAcc`](../reference/speed-profile.md#setacc)は停止中にだけ受け付けます。以前は、ドライバが書き込みを無視してもファームウェアと保存される設定が値を受け取ったため、レジスタと保存された値が食い違っていました。[`/setVoltageMode`](../reference/voltage-and-current-mode-settings.md#setvoltagemode)と[`/setCurrentMode`](../reference/voltage-and-current-mode-settings.md#setcurrentmode)は、ドライバが受け付けたときだけモードを変えます。電流モードのSTEP400のモータへの`/setMicrostepMode`は、1/16より細かいステップモードには`CommandIgnored`を返します。255のときは、モータごとに判定します。
- **`HomeSwActivating`。** [`/goUntil`](../reference/homing.md#gountil)と[`/goUntilRaw`](../reference/motor-control.md#gountilraw)は、エラーの一覧にあるとおり`HomeSwActivating`を送信します（以前は`HomeSwActivated`でした）。`/reportError`に従います。サーボモード中のモータに対する`/goUntil`、`/goUntilRaw`、[`/releaseSw`](../reference/homing.md#releasesw)は`InServoMode`を返し、何もしません。
- 新しいコマンドのエラー: `BrakeReleaseFailed`、`BrakeEngagedOnHiZ`、`ServoModeCancelledOnHiZ`、`MotorNotHiZ`、`MotorNotStopped`。[`/error/command`](../reference/automatically-sent-messages.md#error-command)をご覧ください。

#### ボードが送信するメッセージ {#v2-2-0-messages}

- **`/booted`に2番目の引数`resetCause`が付きました**: `/booted myId resetCause`。引数の数を厳密に確認するクライアントは更新が必要です。番号は、0が不明、1が電源投入、2が電源電圧の低下、3がリセットピン、4がウォッチドッグ、5がソフトウェアリセット、6がCPU動作異常です。1と2はどちらも電源によるリセットとして扱い（SAMD21では、普通の電源投入でも2になることが多くあります）、知らない番号は「その他」として扱ってください。[`/booted`](../reference/automatically-sent-messages.md#booted)をご覧ください。
- **`T`/`F`で送信していた真偽値は、整数の0/1になりました**（型タグ`i`）。対象は、`/uvlo`の通知（[`/uvlo`](../reference/automatically-sent-messages.md#uvlo)）と、`/lowSpeedOptimizeThreshold`の3番目の引数（[`/getLowSpeedOptimizeThreshold`](../reference/motor-driver-settings.md#getlowspeedoptimizethreshold)）です。
- **[`/overCurrent`](../reference/automatically-sent-messages.md#overcurrent)と[`/stall`](../reference/automatically-sent-messages.md#stall)**は、状態が始まったときにすぐ送信され、続く間は、モータごと・種類ごとに最短200ms間隔で送信されます。以前は、状態を読み出すたびに送信していました。
- **ドライバの状態を5msごとに読み出します**（以前は10ms）。状態の通知（`/busy`、`/HiZ`、`/homeSw`、`/dir`、`/motorStatus`、`/swEvent`、`/uvlo`、`/thermalStatus`、`/limitSw`）は最大5ms早く届き、変化したときだけ送信される点は同じです。位置レポートとほかの10msごとの処理は変わりません。[通知のタイミング](../guides/alarms-and-protection.md#timing)をご覧ください。
- **[`/getStatus`](../reference/motor-driver-settings.md#getstatus)と[`/getStatusList`](../reference/motor-driver-settings.md#getstatuslist)は、ドライバのラッチされたフラグを消さなくなりました**。`/getStatus`がフラグを消したために通知が失われることはありません。フラグを消すのは状態のポーリングだけなので、最初の`/getStatus`の直後にもう一度送信すると、同じフラグが見えることがあります。
- サーボモード中にドライバが自分で無励磁になったとき（過電流、過熱、UVLO）は、ブレーキの有無によらずサーボモードを解除して`/error/command ServoModeCancelledOnHiZ`を送信します。[ドライバが自分で無励磁になったとき](../guides/alarms-and-protection.md#hiz-by-itself)をご覧ください。
- 受信したアドレスパターンは、ファームウェア自身のパーサで照合します。まれなケース（たとえば`{...}`のリストの後ろに文字が続く場合）では、結果が以前と異なることがあります。

#### 設定と値 {#v2-2-0-settings}

- **Rawコマンドで行った設定は残ります**。`/setSpeedProfileRaw`、`/setMaxSpeedRaw`、`/setMinSpeedRaw`、`/setFullstepSpeedRaw`、`/setAccRaw`、`/setDecRaw`は、`/saveConfig`が保存し`/resetMotorDriver`が再び適用する設定も変えます。以前はレジスタだけを変えていました。`/setMinSpeedRaw`はビット12を無視します。[`/setAccRaw`](../reference/speed-profile.md#setaccraw)をご覧ください。
- [`/setStallThreshold`](../reference/alarm-settings.md#setstallthreshold)は、保存される値も変えます（以前はレジスタだけを変えていました）。1つのモータへの[`/setPositionReportInterval`](../reference/motor-driver-settings.md#setpositionreportinterval)は、保存されている位置リストレポートの間隔も消します。
- [`/getKval`](../reference/voltage-and-current-mode-settings.md#getkval)、[`/getTval`](../reference/voltage-and-current-mode-settings.md#gettval)、[`/getTval_mA`](../reference/voltage-and-current-mode-settings.md#gettval_ma)（STEP400）は、レジスタではなく設定を返します。ブレーキのあるモータで引き上げられたKVAL_HOLDも含みます。
- **[`/getSpeedProfile`](../reference/speed-profile.md#getspeedprofile)が返す加速度と減速度が約4.9%小さくなります**。データシートと一致するようになりました（ドライバライブラリv1.2.0）。[`/setAcc`](../reference/speed-profile.md#setacc)、`/setDec`、`/setSpeedProfile`は最も近いレジスタの値に丸めるので、書き込まれる値が1LSBずれることがあります。
- [`/getMinSpeed`](../reference/speed-profile.md#getminspeed)は、低速最適化が有効なモータには、1つのモータでも255でも0.0を返します。`/setMinSpeed 255`は、モータごとの低速最適化の設定を確認します。[`/getDir`](../reference/motor-driver-settings.md#getdir)` 255`は回転方向を返します（以前は無励磁の状態を返していました）。
- STEP400: スルーレートの値5（980V/µs、初期値）が、データシートのとおりに書き込まれるようになり、初期設定のままでのスイッチングが以前より速くなります（[`driverSettings.slewRate`](../connections/configuration-items.md#driversettings-slewrate)）。最大速度0は、`/setMaxSpeed`、`/setSpeedProfile`、設定`maxSpeed`で1として書き込まれます。`/setFullstepSpeed`はBOOST_MODEビットを保ちます。
- `/setMinSpeedRaw`は、低速最適化が有効な間は保存される値だけを変えます。`/activate 1`はLEDを切り替えなくなりました（デバッグ用のコードでした）。[`/goUntilRaw`](../reference/motor-control.md#gountilraw)は速度を20ビットに制限し、`/goUntilRaw 255`は速度をレジスタの値として解釈します。[`/releaseSw`](../reference/homing.md#releasesw)は、動作の引数をほかの真偽値の引数と同じように解釈します（0.5は0でした）。
- **起動時の原点復帰**（`homingAtStartup`）は、ブレーキが有効なとき、先にブレーキを解放してから原点復帰を始めます（[`driverSettings.homingAtStartup`](../connections/configuration-items.md#driversettings-homingatstartup)）。

#### 動作、スイッチ、原点復帰 {#v2-2-0-motion}

- **[`/goTo`](../reference/motor-control.md#goto)、[`/goHome`](../reference/position-management.md#gohome)、[`/goMark`](../reference/position-management.md#gomark)、`/combine/goTo`が、HOMEスイッチまたはLIMITスイッチで動作を禁止しているときの回転方向を正しく判定します**（[`/setProhibitMotionOnHomeSw`](../reference/alarm-settings.md#setprohibitmotiononhomesw)、[`/setProhibitMotionOnLimitSw`](../reference/alarm-settings.md#setprohibitmotiononlimitsw)）。以前は、目標が2048ステップより近いと向きが逆になり、2^21ステップを超えるとまた誤っていました。今は、ドライバと同じ最短の向きです。スイッチの近くの動作が、v2.1.0と異なることがあります。
- **1つのモータへの[`/hardHiZ`](../reference/motor-control.md#hardhiz)は、先に減速停止を送信しなくなりました**。どの形でも同じ動作になります。
- **停止と無励磁のコマンドは、ブレーキが無効なモータでも、待機中の動作を取り消します**。`/softStop`、`/hardStop`、`/softHiZ`、`/hardHiZ`、`/enableServoMode`、`/resetMotorDriver`が、BUSYフラグを待っている`/goTo`など、原点復帰、サーボモードを取り消します。以前は、停止したモータが再び動き出したり、取り消した原点復帰のタイムアウトが、無励磁にしたモータに即停止を送信したりしました。受け付けられた動作コマンドは、待っている`/goTo`も取り消します。
- 自動の即停止は、ブレーキが無効でも、ドライバが無励磁のモータには送信されません（`/setProhibitMotionOnHomeSw`によるHOMEスイッチ、LIMITスイッチ、サーボモード中のスイッチのイベント、`/goUntil`と`/releaseSw`のタイムアウト）。即停止は無励磁のドライバを励磁します。原点復帰の状態を消す動作コマンドは、直接送信した`/goUntil`の状態も消すようになりました。

#### サーボモード {#v2-2-0-servo}

- **更新周期は5msです**（以前は10msで、位置レポートが有効だと約7〜13msの間で揺れていました）。積分と微分の項は周期で換算するので、同じ`kP`、`kI`、`kD`でほぼ同じ応答になるように作られていますが、応答が変わることがあるので、必要ならゲインを調整し直してください。[サーボモード](../guides/servo-mode.md)をご覧ください。
- サーボモードを有効にすると、PID制御の積分と前回の誤差が消えます。位置の誤差は、ABS_POSの範囲の端を正しく折り返します。STEP400: HOMEスイッチとLIMITスイッチを別々に判定します。

#### 電磁ブレーキ {#v2-2-0-brake}

- **STEP800では、ブレーキ出力は、ブレーキの状態が変わるとすぐ変わります**（0.2〜0.3ms）。以前は10〜20ms後でした。
- **ブレーキは6つの状態を持つ状態機械に従います**。[`/getBrakeStatus`](../reference/brake.md#getbrakestatus)で取得できます。ブレーキが有効なモータでは、コマンドの動作が変わりました。詳しくは[コマンドとブレーキ](../guides/electromagnetic-brake.md#commands)の表をご覧ください。主な点は次のとおりです。
  - ブレーキが解放されているときの`/activate 1`は何もしません（以前は即停止を送信していました）。コマンドの後の状態の読み出しで、ドライバが励磁されているときだけブレーキを解放します。そうでなければブレーキは保持状態のままで、`BrakeReleaseFailed`を送信します。
  - 回転中のモータへの`/activate 0`は、減速し、停止したらブレーキを保持状態にします。`/softHiZ`と同じです。
  - `/free`の後は、動作コマンドか`/activate 1`でモータがReleased（解放）の状態に戻ります。モータが停止しても、ブレーキを保持状態にしなくなりました。
  - ブレーキが保持状態のとき、または`/free`の後は、`/softStop`、`/hardStop`、`/enableServoMode 0`は何もしません。ブレーキが解放されていないときの`/enableServoMode 1`と`/homing`は`BrakeEngaged`を返します。
  - `/resetMotorDriver`と`/enableElectromagnetBrake`は、安全な状態でだけ受け付けます。そうでなければ`CommandIgnored`です（USBシリアルで読み込む設定にも同じ規則が働き、警告を表示します）。
  - `/softHiZ`か`/activate 0`で減速している間に`/activate 1`や動作コマンドを受けると、ブレーキを保持状態にする予定が取り消され、ブレーキは解放されたままになります（以前は`/activate 1`が即停止を送信し、あとでモータが停止するとブレーキが保持状態になりました）。停止中のモータでは、`/softHiZ`と`/activate 0`は次の状態の読み出し（最大5ms後）でブレーキを保持状態にします。`/free`の後の`/activate 0`、`/softHiZ`、`/hardHiZ`はすぐに保持状態にします。ブレーキが解放されているモータへの`/hardHiZ`は、先にモータを即停止します。
  - ドライバが自分で無励磁になると、ブレーキを保持状態にし、`BrakeEngagedOnHiZ`を送信します。
  - `/softHiZ`か`/activate 0`のために減速している間（Stopping）に停止コマンドを受けると、ブレーキを保持状態にする予定が取り消され、状態はReleasedに戻ります。これは意図した動作で、最後に受けたコマンドが優先されます（[ブレーキを保持状態にする途中での停止](../guides/electromagnetic-brake.md#stopping)）。
- **保持電流**: ブレーキが有効なモータが再び励磁されるたびに、KVAL_HOLD（TVAL_HOLD）がKVAL_RUN（TVAL_RUN）の半分以上に引き上げられます。`/free`の後も同じになりました（[保持電流](../guides/electromagnetic-brake.md#hold-current)）。
- **再起動、ウォッチドッグ、CPU動作異常**: [`/resetDevice`](../reference/system-settings.md#resetdevice)とUSBシリアルの`R`コマンドは、先に回転中のモータを停止し、ブレーキを保持状態にし、移行時間の最大値（最大1s）を待ちます。**ウォッチドッグは、ボードの処理が約250ms停止すると、それを検出します**。ブレーキの有無によりません（v2.1.0は約62.5ms）。これより長く処理を停止するコマンドや負荷があると再起動しますが、知られているものはありません。ブレーキがあるときは、先にすべてのブレーキを保持状態にし、最大1s後に再起動します（`resetCause`は4）。CPU動作異常のときは、すべてのブレーキを保持状態にして再起動し、`resetCause`は6です（[再起動、ウォッチドッグ、CPU動作異常](../guides/electromagnetic-brake.md#restart)）。
- **負荷を支えられない時間はなくなりません**。STEP800では、`setup()`でドライバをリセットする前にブレーキ出力を保持状態にします。電源投入時は最大約2s、リセットや電源電圧の低下の後は約0.6s、解放されたままです（[v2.2.0についての補足](#v2-3-0-notes-2-2-0)で訂正しました。この項目は、はじめ約250msと0.5sとしていました）。[負荷を支えられない時間](../guides/electromagnetic-brake.md#unsupported)をご覧ください。

#### ネットワーク {#v2-2-0-network}

- **`/destIp`が遅れて返ることがあります。** [`/setDestIp`](../reference/system-settings.md#setdestip)が送信先のMACアドレスの解決を始めたときは、アドレスが解決されてから返信します。有線では数ms、Wi-Fiでは数秒までかかります。返ってこなければ、`/setDestIp`を送信し直してください。解決の間（数秒まで）は、送信先へのメッセージを捨てます。ブロードキャストの`/booted`は送信されます。ボードが動いているかは、`/getVersion`のように返信のあるコマンドで確認してください。[送信先と`/setDestIp`](../guides/communication-and-messages.md#setdestip)をご覧ください。
- **同じIPアドレスの別の機器（別のPCやネットワークアダプタ）に替えたクライアント**は、前の機器の最後のパケットから1.5s以上あとに、新しい機器から`/setDestIp`を送信すると、使えるようになります。以前は、ボードを再起動するまで古いMACアドレスに送信し続けていました。
- ARPに一度も答えない送信先への送信が、メッセージごとに処理を停止することはなくなりました。送信を1s停止してから再試行します（その間のメッセージは捨てられます）。W5500の再送時間は20ms、再試行は2回です。
- MACアドレスは、起動時、IDの変更の後、Ethernetのリンクが復帰したとき（`destIp`が設定されていれば）にも解決します。ボードは、ブロードキャストアドレスのUDPポート9と`destIp`のUDPポート9に、それぞれ1バイトを送信し、その間`destIp`へのメッセージは捨てられます。`destIp`への送信が失敗すると送信を1s停止し、`destIp`からのパケットで再開します。
- `isMyIpAddId`や`isOutPortAddId`で、.254を超えるアドレスや65535を超えるポートは使われなくなりました。IDを足さず、USBシリアルに警告を表示します（[ネットワークとDIPスイッチ](../connections/network-and-dip-switch.md)）。

#### microSDカード {#v2-2-0-sd}

- 名前が`.`で始まるファイル（macOSが書き込む`._name.json`など）は、設定ファイルの候補にしません。
- 受け付けられなかった設定ファイルの値は適用しません。初期値を使います。最初の`.json`ファイルが無効なら、そこで探索を終えます。優先順位は同じで、`config.txt`、続いて最初の有効な`.json`です。
- exFATのカードは`No SD card`として扱い、中身には触れません。PlatformIOのビルドもArduino IDEのビルドも同じです。カードはFAT16かFAT32でフォーマットしてください。
- 保存は、同じフォルダの隠しファイル`.<name>.tmp`に書き込み、書き込み終えてから保存先のファイルを置き換えます。保存に失敗しても古いファイルが残ります。[カードへの保存](../connections/microsd-card.md#saving)をご覧ください。
- ブラウザ設定ツールから受け取った設定は、IDの変更の後でDIPスイッチのIDが2回足されることはなくなりました。受け取ったIPアドレス、ポート、MACアドレスは、再起動で反映されます。

### 追加 {#v2-2-0-added}

- [`/getBrakeStatus`](../reference/brake.md#getbrakestatus): `/brakeStatus motorID state`を返信します（ブレーキが無効なモータは-1、そうでなければ0〜5）。番号は仕様です。
- USBシリアル: 送信先のMACアドレス（`s`、`T`の`destMac`と`arpPending`）、名前つきのブレーキの状態、`T`の`mcu`、`resetCause`、`resetCauseRaw`、コマンド`p`（処理時間の統計）。テスト用のビルド（`HIL_PROBE`）にはさらにコマンドがあります。[USBシリアル診断](usb-serial-diagnosis.md)をご覧ください。
- ハードウェアインザループのテスト装置`tools/hil/`と、処理時間の測定用のプローブ（STEP800、`HIL_PROBE`ビルド）は、ファームウェアの開発者向けです。

### 変更（内部） {#v2-2-0-changed}

OSCクライアントからは見えない、または処理時間にだけ現れる変更です。

- ウォッチドッグはAdafruit SleepyDogライブラリではなくファームウェア自身が動かします。メインループは5msごとのスロットで動きます。OSCメッセージは静的バッファで受信、振り分け、送信します（CNMAT OSCライブラリは使いません）。ドライバは1回のデイジーチェーン転送でまとめて読み出します。
- USBシリアルの`R`は、返信の後で最低50ms待ってから再起動するので、返信が届きます。
- USBシリアルの`b`（ブレーキ出力のテスト）は、テスト用のビルドだけで使えます。通常のビルドからはなくなりました。

### 修正 {#v2-2-0-fixed}

- 2^31ms以上のタイムアウト（`goUntilTimeout`、`releaseSwTimeout`）が発生しなくなりました。以前は24.8日以上たつと発生していました。
- **CPU動作異常（HardFault）。** すべてのブレーキをすぐに保持状態にし、移行時間の後に再起動して、`resetCause`は6です。STEP400（R1）では、Ethernetをつないだ状態でUSBケーブルを抜くとCPU動作異常になることがあります。これはボードのハードウェアの問題で、v2.1.0でも起きるので、動作異常そのものは直っていません。変わったのは扱いです。先にブレーキを保持状態にし、再起動を通知します。[USBを抜くとSTEP400が再起動する](troubleshooting.md#usb-unplug)をご覧ください。
- `/setStallThreshold`が保存されない、位置レポートの間隔が32768以上でレポートが無効になる、`/setConfigName`が文字列以外を受け付ける（今は`WrongDataType`を返します）という不具合を直しました。[設定と値](#v2-2-0-settings)と[引数の検査とエラー](#v2-2-0-arguments)をご覧ください。
- サーボモード: 位置レポートがあると更新周期が約7〜13msの間で揺れていました。ブレーキが無効なとき、ドライバが自分で無励磁になっても、次の更新で再び励磁されていました。
- ボードの送信LED（TX）が、位置レポートの送信でも点滅するようになりました（以前はすぐに消えていました）。見た目だけの変更です。
- USBシリアル: 手で入力した`F<filename>`でボードが再起動する、`R`の返信が失われる、診断の出力のいくつかの項目が誤っていた、という不具合を直しました。
- `/resetDevice`がHardFaultを起こし、ウォッチドッグで再起動されていました。今はソフトウェアリセットで再起動し、`/booted`は5を通知します。
- 動作中のモータへの`/goTo`、`/goToDir`、`/goHome`、`/goMark`と、USBシリアルの`s`が、ドライバのラッチされたフラグを消し、通知が失われることがありました。
- Arduino IDEのビルド: exFATのカードに保存すると、カードのファイルが削除されていました。
- 古いファイルを削除した後で保存に失敗すると、設定ファイルがなくなっていました（[microSDカード](#v2-2-0-sd)）。
- DIPスイッチのIDをIPアドレスに足すとき、.254を超えるとブロードキャストアドレスになったり、数え直されたりしていました。

### ビルドとライブラリ {#v2-2-0-build}

- **ドライバライブラリv1.2.0が必要です**。Ponoor PowerSTEP01 Library（STEP400、STEP100）とPonoor L6470 Library（STEP800、STEP200）です。ファームウェアv2.1.0以前は1.1.xを使います。
- PlatformIOでは、ボードを`platformio.ini`の環境（`step400`、`step800`、`step100`、`step200`）で選びます。`src/boardsDef.h`の行のコメントを外す方法は使いません。Arduino IDEは今も`boardsDef.h`を使います。
- CNMAT OSCライブラリとAdafruit SleepyDogライブラリは不要になりました。SdFat 2.2.3以上、Ethernet 2.0.2以上、ArduinoJson 7.4.1以上（7.x）が必要です。SdFatのバージョンはv2.1.0と同じです。
- [ファームウェアのコンパイル](compile-the-arduino-sketch.md)をご覧ください。

### v2.2.0の既知の問題 {#v2-2-0-known-issues}

- **`canSendMsgBeforeDestIp`は、「`/setDestIp`を受信したか」と値を共有しています。** `/setDestIp`を受信した後に設定を保存する（`/saveConfig`、またはブラウザ設定ツール）と、カードに`true`が書き込まれます。ブラウザ設定ツールが`false`を書き込むと、`/setDestIp`をもう一度送信するまで、ボードは返信を送信しません。保存の後で`/setDestIp`をもう一度送信し、保存したファイルの値を確認してください。[`network.canSendMsgBeforeDestIp`](../connections/configuration-items.md#network-cansendmsgbeforedestip)をご覧ください。**v2.3.0で直りました**（[修正](#v2-3-0-fixed)）。
- **設定ファイルなしでの保存。** 設定ファイルなしで起動した（カードがない、または有効なファイルがない）ボードで保存すると、書き込むバージョンと製品名がないので、ファイルは`information.configVersion`が`[-1, 0]`、`information.targetProduct`が`"---"`で書き込まれます。値は保存されます。正しいバージョンと製品名のファイルが必要なときは、ブラウザ設定ツールで作成してください（**Download JSON**）。**v2.3.0で直りました**（[修正](#v2-3-0-fixed)）。
- **STEP400（R1）は、Ethernetをつないだ状態でUSBケーブルを抜くと再起動することがあります。** ハードウェアの問題で、v2.1.0と同じです。[STEP400](../hardware/step400.md#usb-unplug)をご覧ください。

## v2.1.0 {#v2-1-0}

2026年6月公開（[GitHub Release](https://github.com/ponoor/step-series-universal-firmware/releases/tag/v2.1.0)）。

### 新機能 {#v2-1-0-new}

- **ブラウザ設定ツールへの対応。** シリアルコマンドの`G`、`T`、`{...}`、`R`、`F`で、[ブラウザ設定ツール](../connections/browser-config-tool.md)がUSB（Web Serial API）で設定を読み書きできます。
- **[`/saveConfig`](../reference/system-settings.md#saveconfig)**は、カードを抜かずに、使用中の設定をmicroSDカードに保存します。
- **[`/setConfigName`](../reference/system-settings.md#setconfigname)**は設定名を設定します。[`/getConfigName`](../reference/system-settings.md#getconfigname)の返信には、5番目の引数`configFilename`（カード上のファイル名）が付きました。
- **長いファイル名。** 設定ファイルは8.3形式のファイル名に限られなくなりました。ファームウェアは先に`config.txt`を読み込み、次にアルファベット順で最初の`.json`ファイルを読み込みます（[ボードが読み込むファイル](../connections/microsd-card.md#files)）。

### 変更 {#v2-1-0-changes}

- SDライブラリを`arduino-libraries/SD`から`greiman/SdFat`v2に変えました（長いファイル名のため）。Arduino IDE用のスケッチのフォルダはリポジトリから削除しました。Arduino IDE用のスケッチは、各リリースのアセットの`step-series-universal-firmware.zip`です。
- STEP400の設定のキー`goUnitlTimeout`（テンプレートの綴りの誤り）を受け付けます。ファームウェアは`goUntilTimeout`を読み込み、なければ`goUnitlTimeout`を読み込みます。以前（v2.0.0）は`goUntilTimeout`しか読み込まなかったので、綴りの誤ったキーの値は黙って無視され、初期値（10000ms）が使われていました。

### 移行時の注意 {#v2-1-0-migration}

- v2.0.0の設定ファイルは互換です（設定のバージョンは同じです）。古いテンプレートから作成したSTEP400の設定ファイルには、`goUnitlTimeout`が入っていることがあります。v2.0.0はこの値を無視し、v2.1.0以降は使います。意図した値か確認してください。キーを`goUntilTimeout`に直すことを勧めますが、必須ではありません。
- 長いファイル名が使えますが、`config.txt`が先に読み込まれる点は変わりません。

## v2.0.0 {#v2-0-0}

2025年10月公開（[GitHub Release](https://github.com/ponoor/step-series-universal-firmware/releases/tag/v2.0.0)）。**同じコマンドでも、実際の動きが変わります。**

- **速度の計算を、実際の動きに合うように直しました**。加速と減速には、v1.xの2倍の時間がかかります。速度はわずかに遅くなります。詳しくは、[PowerSTEP01ライブラリのissue](https://github.com/ponoor/Ponoor_PowerSTEP01_Library/issues/4)をご覧ください。
- **状態のポーリング周期を1msから10msに、サーボの更新周期を10msに変えました**。測定した処理速度に基づく変更で、OSC通信による干渉を減らします。サーボモードの目標位置への追従が、v1.xと異なることがあります（v2.2.0で、状態の読み出しとサーボの更新が5msになりました）。
- v1.xから更新するときは、動きを確認し、スピードプロファイル、コマンドのタイミング、上位の制御を調整してください。

## それ以前のバージョン {#earlier}

STEPシリーズ（STEP400、STEP800、およびSTEP100 / STEP200の派生）のファームウェアは、v2.0.0より前は、リポジトリ[step-series-universal-firmware](https://github.com/ponoor/step-series-universal-firmware)でv0.xとv1.xとして開発されていました。これらのバージョンの詳しい変更履歴はありません。GitHubの[Releases](https://github.com/ponoor/step-series-universal-firmware/releases)とタグをご覧ください。それより前のSTEP400とSTEP800のファームウェアは、リポジトリ[ponoor/STEP400](https://github.com/ponoor/STEP400)と[ponoor/STEP800](https://github.com/ponoor/STEP800)にあります。
