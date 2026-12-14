extends SceneTree

# Isolated interaction tests. No session, remote account or saved game.
const UI := preload("res://duel_theme.gd")
const Choices := preload("res://duel_choices.gd")
const REFS := ["101140152:SR","102050145:SR","102050090:OHR:adjusted","103000334:UR","105110115:SR"]
var panel:=Choices.new()
var chosen: Array[int]=[]
var sent: Array=[]
var inspected: Array=[]
var changed:=0
var checks:=0
var failures:=0
var shots:=""
var leaked_clicks:=0

func _initialize() -> void:
	_run.call_deferred()

func _check(ok: bool, detail: String) -> void:
	checks+=1
	if not ok:
		failures+=1
		printerr("FAIL: ",detail)

func _capture(name: String) -> void:
	if not shots: return
	await RenderingServer.frame_post_draw
	_check(root.get_texture().get_image().save_png(shots.path_join(name+".png"))==OK,"capture "+name)

func _card(id: int) -> Dictionary:
	var ref: String=REFS[(id-1)%REFS.size()]
	return {"id":id,"cardId":id,"ref":ref.left(9),"uniqueId":ref,"name":"单位%d"%id,
		"zone":"query","sourceZone":"unit","type":"UNIT","owner":0,"kind":"query"}

func _state(low:=0, high:=2, n:=3) -> Dictionary:
	var options: Array=[]
	for i in n: options.append(_card(i+1))
	return {"step":"query","action":"确认目标","prompt":"选择最多 2 个红色单位","min":low,"max":high,
		"pending":{"name":"无名的武器工匠"},"queryType":"SELECT_CARD","callbackKey":"DECLARE_EFFECT_TARGETS",
		"buttons":[],"options":options,"payment":{}}

func _pay(kind: String, amount: int, low: int, high: int, cap: int) -> Dictionary:
	var v:=_state(low,high,4)
	v.step="payment"
	v.queryType="SELECT_PAYMENT"
	v.pending.name="骑士的誓言"
	v.action="确认支付"
	v.payment={"kind":kind,"remaining":amount,"cost":amount,"capacity":cap}
	v.buttons=[{"id":1006,"kind":"cancel","label":"重新选择"}]
	for c in v.options:
		c.kind=kind
		c.paymentMin=3 if kind=="crystal" else 1
		c.paymentMax=c.paymentMin
	return v

func _open(v: Dictionary) -> void:
	sent=[]
	inspected=[]
	chosen.clear()
	panel.open(v,chosen)

func _mouse(at: Vector2, down: bool, button:=MOUSE_BUTTON_LEFT) -> void:
	var e:=InputEventMouseButton.new()
	e.position=root.get_final_transform()*at
	e.global_position=e.position
	e.button_index=button
	e.pressed=down
	e.button_mask=MOUSE_BUTTON_MASK_LEFT if down else 0
	root.push_input(e,false)
	await process_frame

func _click(at: Vector2, button:=MOUSE_BUTTON_LEFT) -> void:
	await _mouse(at,true,button)
	await _mouse(at,false,button)

func _point(i:=0) -> Vector2:
	return panel.option_tiles[i].get_global_rect().get_center()

func _targets() -> void:
	var v:=_state()
	_open(v)
	await process_frame
	_check(panel.position.y>=658.0 and panel.size.x<=1066.0 and panel.contains_point(_point()),"expanded below unit row and capped <= 2/3")
	var w3 := panel.size.x
	_open(_state(0,2,7))
	await process_frame
	var w7 := panel.size.x
	_open(_state(0,2,14))
	await process_frame
	var w14 := panel.size.x
	_check(w3<w7 and w7<=1066.0 and w14<=1066.0,"dynamic width scales and stays <= 2/3 width")
	_open(v)
	await process_frame
	_check(not panel.contains_point(Vector2(660,520)),"board remains interactive")
	await _click(_point(1))
	_check(chosen==[2] and sent.is_empty() and changed>0,"shared selection")
	await _capture("choices-target")
	await _click(panel.toggle.get_global_rect().get_center())
	_check(panel.collapsed and panel.get_global_rect()==Choices.COMPACT and chosen==[2],"collapse retains draft")
	panel.pick(3)
	_check(sent.is_empty() and chosen==[2,3],"optional full waits")
	panel.pick(1)
	_check(chosen==[2,3],"no overflow")
	panel.pick(2)
	_check(chosen==[3],"board tap deselects")
	await _capture("choices-compact")
	await _click(panel.toggle.get_global_rect().get_center())
	_check(not panel.collapsed and chosen==[3] and panel._badges[3].text=="1","renumber after expanding")
	await _click(_point(2))
	panel.confirm()
	panel.confirm()
	_check(sent==[[]],"zero targets is legal and submits once")
	_open(_state(1,1))
	panel.pick(2)
	panel.pick(2)
	_check(sent==[[2]] and not panel.primary,"single submits once")
	_open(_state(0,1))
	_check(panel.primary.text=="" and panel.primary.get_meta("action_text","")=="不选" and panel.primary.get_meta("icon","")=="skip_confirm","optional one has an icon skip route")
	panel.confirm()
	_check(sent==[[]],"optional one can decline")
	_open(_state(2,2))
	panel.pick(3)
	_check(sent.is_empty() and panel.back() and chosen.is_empty(),"undo first fixed")
	panel.pick(2)
	panel.pick(1)
	_check(sent==[[2,1]],"fixed targets auto-submit in order")
	v=_state(2,2)
	v.callbackKey="REORDER"
	_open(v)
	panel.pick(1)
	panel.pick(2)
	_check(not sent and not panel.primary.disabled,"other fixed queries wait for confirmation")
	_open(_state(0,2,22))
	panel.pick(1)
	panel._draw_page(1)
	var other:=int(panel.option_tiles[0].get_meta("choice_id"))
	panel.pick(other)
	panel.set_collapsed(true)
	panel.set_collapsed(false)
	_check(panel.page==1 and chosen==[1,other] and panel._badges[other].text=="2","page and order preserved")
	panel.confirm()
	_check(sent==[[1,other]],"cross-page submission")

func _payment() -> void:
	_open(_pay("crystal",5,0,1,5))
	_check(panel.primary.text=="" and panel.primary.get_meta("action_text","")=="不用菲晶" and panel.primary.get_meta("icon","")=="skip_confirm","optional crystal")
	panel.confirm()
	_check(sent==[[]],"skip crystal step only")
	_open(_pay("crystal",5,1,1,1))
	panel.confirm()
	_check(not sent and panel.primary.disabled,"required crystal")
	panel.pick(2)
	_check(not sent and panel.primary.get_meta("action_text","")=="确认菲晶" and panel.primary.get_meta("icon","")=="confirm","partial crystal requires explicit confirmation")
	panel.confirm()
	_check(sent==[[2]],"partial crystal continues")
	var v:=_pay("crystal",5,0,1,5)
	v.options[1].paymentMax=5
	v.options[1].paymentMin=5
	_open(v)
	panel.pick(2)
	_check(not sent and panel.primary.get_meta("action_text","")=="确认支付" and panel.primary.get_meta("icon","")=="confirm","substitute covers full cost")
	v=_pay("tap",2,0,2,2)
	_open(v)
	panel.pick(1)
	_check(not sent and panel.progress.text=="横置抵 1 费" and panel._remaining.text=="侵蚀支付 1 费","pay split")
	_check(panel.toggle.get_meta("icon","")=="collapse","collapse button uses icon")
	await _capture("choices-payment")
	panel.set_collapsed(true)
	_check(panel.toggle.get_meta("icon","")=="expand","expand button uses icon")
	panel.pick(3)
	_check(panel.progress.text=="抵 2 / 2 费" and not sent,"compact progress")
	panel.confirm()
	_check(sent==[[1,3]],"manual payment at maximum")
	_open(v)
	panel.confirm()
	_check(sent==[[]],"zero tap means pay from erosion")
	v=_pay("tap",4,1,4,1)
	v.payment.cost=7
	v.options[1].paymentMax=3
	_open(v)
	panel.pick(1)
	_check(panel.primary.disabled,"one low-value tap cannot pay")
	panel.pick(2)
	_check(not panel.primary.disabled and "2–4" in panel.progress.text,"variable unit values")
	_check(panel.back() and chosen==[1] and panel.back() and not sent,"back edits selection first")
	_check(panel.back() and sent==[[1006]],"cancel only when offered")
	v=_pay("erosion",2,2,2,0)
	v.buttons=[]
	_open(v)
	panel.pick(1)
	_check(panel.primary.disabled,"negative cost requires exact cards")
	panel.pick(2)
	_check(not sent and panel.primary.get_meta("action_text","")=="支付侵蚀" and panel.primary.get_meta("icon","")=="confirm","negative cost not auto-submitted")
	panel.confirm()
	_check(sent==[[1,2]],"negative payment")
	v=_state(0,1)
	v.step="erosion"
	_open(v)
	panel.pick(1)
	_check(not sent and panel.primary.get_meta("action_text","")=="确认取回","erosion phase is not a target or cost")

func _gestures() -> void:
	_open(_state(1,1))
	await process_frame
	var p:=_point()
	await _click(p,MOUSE_BUTTON_RIGHT)
	_check(inspected==[1] and sent.is_empty(),"right click preview")
	await _mouse(p,true)
	await create_timer(.55).timeout
	await _mouse(p,false)
	_check(inspected==[1,1] and not sent,"long press never selects")
	await _mouse(p,true)
	var motion:=InputEventMouseMotion.new()
	motion.position=root.get_final_transform()*(p+Vector2(27,0))
	motion.global_position=motion.position
	motion.button_mask=MOUSE_BUTTON_MASK_LEFT
	root.push_input(motion,false)
	await _mouse(p,false)
	_check(not sent,"drag never selects")
	await _click(p)
	_check(sent==[[1]],"fresh tap after preview")
	var v:=_state(0,2)
	v.options[0].type="CHOICE"
	v.options[0].faceDown=true
	_open(v)
	panel.pick(2)
	_check(panel.inspect_at(_point()) and not inspected and chosen==[2],"hidden card cannot reveal")
	_check(panel.inspect_at(_point(1)) and inspected==[2] and chosen==[2],"details preserve draft")
	v.options[0].type="UNIT"
	v.options[0].sourceZone="back"
	_open(v)
	await process_frame
	panel.pick(2)
	await _click(_point(),MOUSE_BUTTON_RIGHT)
	_check(inspected==[1] and chosen==[2] and not sent,"public back preview preserves selected order")
	await _mouse(_point(),true)
	await create_timer(.55).timeout
	await _mouse(_point(),false)
	_check(inspected==[1,1] and chosen==[2] and not sent,"tray back long press never selects")
	v=_state(1,1,2)
	v.queryType="ASK_TRIGGER"
	v.options=[{"id":10000,"name":"发动效果","type":"CHOICE"},{"id":10001,"name":"放弃发动","type":"CHOICE"}]
	_open(v)
	await process_frame
	_check(panel.size.x<=620.0 and panel.size.y>=270.0,"text choice popup is narrower and taller")
	_check(panel.option_tiles[0].size.x>panel.option_tiles[0].size.y,"text choice options stay wide rows")
	await _capture("choices-text")
	panel.pick(10000)
	_check(not sent and panel.primary.get_meta("action_text","")=="确认选择","trigger is not a target")
	panel.confirm()
	_check(sent==[[10000]],"explicit trigger answer")
	var zones := ["grave","exile","deck","item","hand","unit","erosion","back"]
	var src_v := _state(0,3,zones.size())
	src_v.buttons=[{"id":1006,"kind":"cancel","label":"重新选择"}]
	for i in zones.size():
		src_v.options[i].sourceZone = zones[i]
		src_v.options[i].owner = i % 2
	_open(src_v)
	await process_frame
	for i in zones.size():
		_check(panel.option_tiles[i].get_meta("source_zone","") == zones[i], "candidate source icon " + zones[i])
	await _capture("choices-sources")
	v=_state(0,0,0)
	v.action=""
	v.buttons=[{"id":1008,"label":"发动神依","kind":"accept"},{"id":1007,"label":"放弃","kind":"pass"}]
	_open(v)
	await process_frame
	for b in panel._extra.get_children():
		if b.get_meta("command_id",0)==1007:
			await _click(b.get_global_rect().get_center())
	_check(sent==[[1007]],"button-only query")
	_check(leaked_clicks==0,"tray absorbs all clicks in its bounds")

func _native() -> void:
	# Optional smoke test against the locally compiled library. No HTTP calls.
	var engine:=ClassDB.instantiate("OverheatFullSession") as Object
	if not engine:
		_check(false,"native library not present")
		return
	var deck: Array=Array(engine.decode_code("GihIjIjYOVY1kX2fdZtTRgFcWXj6dQw"))
	var request:={"op":"start","deck":deck,"seed":43431,"auto":true,"order":"first"}
	var seen:={}
	var detailed_payments:=0
	for i in 120:
		var raw: String=engine.dispatch(JSON.stringify(request))
		var view: Dictionary=JSON.parse_string(raw)
		if view.get("error","") or view.get("done",false):
			_check(not view.get("error",""),"native result "+str(view.get("error","")))
			break
		var ids: Array=view.suggested.map(func(id):return int(id))
		if Choices.handles(view):
			_open(view)
			seen[view.step]=int(seen.get(view.step,0))+1
			if view.step=="payment" and view.get("payment",{}):
				detailed_payments+=1
				_check(view.payment.has("capacity") and view.options.all(func(c):
					return c.has("paymentMin") and c.has("paymentMax")),"payment values supplied")
			if i%2==0: panel.set_collapsed(true)
			if ids.size()==1 and view.buttons.any(func(b): return int(b.id)==ids[0]):
				panel.set_collapsed(false)
				for b in panel._extra.get_children():
					if b.get_meta("command_id",0)==ids[0]: b.pressed.emit()
			else:
				for id in ids: panel.pick(id)
				if not sent: panel.confirm()
			if sent!=[ids]:
				_check(false,"%s wanted %s sent %s"%[view.step,ids,sent])
				break
			ids=sent[0]
			await process_frame
		request={"op":"act","revision":int(view.revision),"ids":ids}
	_check(seen.has("payment") and seen.has("query") and seen.has("erosion"),"native payment, target and erosion choices")
	print("NATIVE CHOICES ",seen," detailed_payments=",detailed_payments)

func _run() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--capture="):
			shots=arg.trim_prefix("--capture=")
			DirAccess.make_dir_recursive_absolute(shots)
	UI.fonts()
	var canvas:=Control.new()
	root.add_child(canvas)
	UI.button(canvas,"",UI.SCREEN,func(): leaked_clicks+=1)
	canvas.add_child(panel)
	panel.command.connect(func(ids):sent.append(ids))
	panel.inspect.connect(func(c):inspected.append(c.id))
	panel.changed.connect(func():changed+=1)
	_check(Choices.handles({"step":"effect"}) and not Choices.handles({"step":"main"}),"routing")
	await _targets()
	await _payment()
	await _gestures()
	if "--native" in OS.get_cmdline_user_args():
		await _native()
	print("CHOICES checks=",checks," failures=",failures)
	quit(1 if failures else 0)
