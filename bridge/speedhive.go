package main

// Speedhive source: when Orbits has no scoreboard (RMonitor) output, it still uploads live timing to MYLAPS
// Speedhive. The bridge reads that public live timing (lt-api.speedhive.com) about once a second and turns it
// into the same RMonitor records the app already reads. Needs internet; a few seconds behind the track.
// The bridge then runs on any computer with internet, not only on the timing network.

import (
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

var speedhiveAPI = "https://lt-api.speedhive.com/api"

var shClient = &http.Client{Timeout: 8 * time.Second}

type shEvent struct {
	ID string `json:"id"`
	N  string `json:"n"`
	Dt string `json:"dt"`
}

type shSession struct {
	ID    string `json:"id"`
	F     int    `json:"f"` // 0 = running
	RnNam string `json:"rnNam"`
	GNam  string `json:"gNam"`
	Stod  string `json:"stod"`
	RcTm  string `json:"rcTm"`
}

type shRow struct {
	ID   string `json:"id"`
	No   string `json:"no"`
	Nam  string `json:"nam"`
	Pos  string `json:"pos"`
	Ls   int    `json:"ls"`
	LsTm string `json:"lsTm"`
	BtTm string `json:"btTm"`
	TTm  string `json:"tTm"`
}

type shData struct {
	shSession
	L []shRow `json:"l"`
}

func shGet(url string, v any) error {
	req, _ := http.NewRequest("GET", url, nil)
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "dk-bridge/"+version)
	r, err := shClient.Do(req)
	if err != nil {
		return err
	}
	defer r.Body.Close()
	if r.StatusCode != 200 {
		return fmt.Errorf("speedhive: HTTP %d", r.StatusCode)
	}
	return json.NewDecoder(r.Body).Decode(v)
}

func shTime(s string) time.Time {
	t, _ := time.Parse("02-01-2006 15:04:05.000", s)
	return t
}

// findSpeedhiveEvent: the newest live-timing event of this timing account (event ids start with it).
func findSpeedhiveEvent(account string) (shEvent, error) {
	var best shEvent
	for _, paid := range []string{"false", "true"} {
		var res struct {
			LiveEvents []shEvent `json:"LiveEvents"`
		}
		if err := shGet(speedhiveAPI+"/events?userName=&paidOnly="+paid, &res); err != nil {
			return best, err
		}
		for _, e := range res.LiveEvents {
			if strings.HasPrefix(e.ID, account+"-") && (best.ID == "" || shTime(e.Dt).After(shTime(best.Dt))) {
				best = e
			}
		}
	}
	if best.ID == "" {
		return best, fmt.Errorf("Speedhive: no live event for account %s (is Orbits uploading to Speedhive?)", account)
	}
	return best, nil
}

// pickSession: the running session, else the one that started last.
func pickSession(ss []shSession) (shSession, bool) {
	better := func(a, b shSession) bool { // a better than b
		if (a.F == 0) != (b.F == 0) {
			return a.F == 0
		}
		return !shTime(a.Stod).Before(shTime(b.Stod))
	}
	var best shSession
	for i, s := range ss {
		if i == 0 || better(s, best) {
			best = s
		}
	}
	return best, len(ss) > 0
}

// shMs: "1:30.538", "51.634", "00:04:33.000" -> ms (0 when empty).
func shMs(s string) int64 {
	s = strings.TrimSpace(s)
	if s == "" {
		return 0
	}
	var ms float64
	for _, p := range strings.Split(s, ":") {
		v, err := strconv.ParseFloat(p, 64)
		if err != nil {
			return 0
		}
		ms = ms*60 + v
	}
	return int64(ms*1000 + 0.5)
}

var reKartNo = regexp.MustCompile(`(?i)^\s*(?:kart|קארט)\s*#?\s*(\d+)\s*$`)

// shKart: the kart number. Names like "kart 26" win over the competitor number.
func shKart(r shRow) (num, name string) {
	if m := reKartNo.FindStringSubmatch(r.Nam); m != nil {
		return m[1], ""
	}
	return r.No, r.Nam
}

// SpeedhiveHeat keeps every lap seen in one session (Speedhive sends only the last lap of each kart).
type SpeedhiveHeat struct {
	session string
	laps    map[string][]shLap
}

type shLap struct {
	n          int
	lap, total int64
}

func (h *SpeedhiveHeat) Lines(d shData) []string {
	if h.session != d.ID {
		h.session, h.laps = d.ID, map[string][]shLap{}
	}
	rows := append([]shRow(nil), d.L...)
	sort.SliceStable(rows, func(i, j int) bool {
		a, _ := strconv.Atoi(rows[i].Pos)
		b, _ := strconv.Atoi(rows[j].Pos)
		return a < b
	})
	flag := "Green"
	if d.F != 0 {
		flag = "Finish"
	}
	run := strings.TrimSpace(d.RnNam)
	if run == "" || run == "New run" {
		run = "מקצה " + shTime(d.Stod).Format("15:04")
	}
	out := []string{
		fmt.Sprintf(`$I,"%s","speedhive"`, d.Stod),
		fmt.Sprintf(`$B,1,"%s"`, strings.ReplaceAll(run, `"`, "'")),
		fmt.Sprintf(`$F,"","00:00:00","%s","%s","%s"`, time.Now().Format("15:04:05"), clockStr(shMs(d.RcTm)), flag),
	}
	for _, r := range rows {
		num, name := shKart(r)
		out = append(out, fmt.Sprintf(`$A,"%s","%s","","%s","","",""`, r.ID, num, strings.ReplaceAll(name, `"`, "'")))
	}
	for i, r := range rows {
		pos := i + 1
		total := shMs(r.TTm)
		out = append(out, fmt.Sprintf(`$G,%d,"%s",%d,"%s"`, pos, r.ID, r.Ls, clockStr(total)))
		if b := shMs(r.BtTm); b > 0 {
			out = append(out, fmt.Sprintf(`$H,%d,"%s",0,"%s"`, pos, r.ID, clockStr(b)))
		}
		ls := h.laps[r.ID]
		if lap := shMs(r.LsTm); r.Ls > 0 && lap > 0 && (len(ls) == 0 || ls[len(ls)-1].n < r.Ls) {
			h.laps[r.ID] = append(ls, shLap{r.Ls, lap, total})
		}
	}
	for _, r := range rows {
		for _, l := range h.laps[r.ID] {
			out = append(out, fmt.Sprintf(`$J,"%s","%s","%s"`, r.ID, clockStr(l.lap), clockStr(l.total)))
		}
	}
	return out
}

// runSpeedhive reads Speedhive live timing until it keeps failing. Returns the reason.
func runSpeedhive(cfg *Config, board *Board) error {
	ev, err := findSpeedhiveEvent(cfg.SpeedhiveAccount)
	if err != nil {
		return err
	}
	fmt.Printf("OK  connected: Speedhive live timing, event %q (%s)\n", ev.N, ev.ID)
	fmt.Println("    Ready. Keep this window open. (Times arrive through the internet, a few seconds late.)")
	board.SetConn(true, "speedhive", "")
	heat := &SpeedhiveHeat{}
	var sess shSession
	fails, n := 0, 0
	lastList, lastEvent := time.Time{}, time.Now()
	for fails < 20 {
		time.Sleep(time.Second)
		if time.Since(lastEvent) > time.Minute { // Orbits may have started a new event
			if e, err := findSpeedhiveEvent(cfg.SpeedhiveAccount); err == nil && e.ID != ev.ID {
				ev, lastList = e, time.Time{}
				fmt.Printf("OK  new Speedhive event %q (%s)\n", ev.N, ev.ID)
			}
			lastEvent = time.Now()
		}
		if time.Since(lastList) > 4*time.Second || sess.F != 0 {
			var e struct {
				Ss []shSession `json:"ss"`
			}
			if err := shGet(speedhiveAPI+"/events/"+ev.ID+"?sessions=true", &e); err != nil {
				fails++
				board.SetConn(false, "", err.Error())
				continue
			}
			lastList = time.Now()
			if s, ok := pickSession(e.Ss); ok {
				if s.ID != sess.ID {
					fmt.Printf("    heat %s %s (%s)\n", s.Stod, s.RnNam, map[bool]string{true: "running", false: "finished"}[s.F == 0])
				}
				sess = s
			}
		}
		if sess.ID == "" {
			continue
		}
		var d shData
		if err := shGet(speedhiveAPI+"/events/"+ev.ID+"/sessions/"+sess.ID+"/data", &d); err != nil {
			fails++
			board.SetConn(false, "", err.Error())
			continue
		}
		if d.ID == "" {
			d.shSession = sess
		}
		fails = 0
		board.SetConn(true, "speedhive", "")
		board.SetLines(heat.Lines(d))
		if n++; n == 1 {
			fmt.Println("OK  receiving Speedhive live timing")
		}
	}
	return fmt.Errorf("Speedhive stopped answering")
}
