package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

const shSample = `{"l":[{"id":"10447621","btTm":"51.634","tTm":"4:15.497","lsTm":"1:30.538","ls":3,"nam":"KART 79","no":"79","pos":"1"},
{"id":"1768900","btTm":"52.739","tTm":"3:57.615","lsTm":"1:01.569","ls":4,"nam":"kart 41","no":"41","pos":"2"},
{"id":"3404306","ls":0,"nam":"kart 26","no":"64","pos":"4"},
{"id":"10380694","btTm":"57.558","tTm":"4:38.002","lsTm":"1:04.949","ls":3,"nam":"Dana","no":"85","pos":"3"}],
"id":"S-1","f":0,"rnNam":"New run","rcTm":"00:05:08.000","stod":"09-12-2026 20:41:00.000"}`

func TestSpeedhiveLines(t *testing.T) {
	var d shData
	if err := json.Unmarshal([]byte(shSample), &d); err != nil {
		t.Fatal(err)
	}
	h := &SpeedhiveHeat{}
	out := strings.Join(h.Lines(d), "\n")
	for _, want := range []string{
		`$I,"09-12-2026 20:41:00.000","speedhive"`,
		`$B,1,"מקצה 20:41"`,
		`"00:05:08.000","Green"`,
		`$A,"3404306","26","","","","",""`,
		`$A,"10380694","85","","Dana","","",""`,
		`$G,1,"10447621",3,"00:04:15.497"`,
		`$G,3,"10380694",3,"00:04:38.002"`,
		`$H,2,"1768900",0,"00:00:52.739"`,
		`$J,"1768900","00:01:01.569","00:03:57.615"`,
	} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %s in\n%s", want, out)
		}
	}
	// next poll: kart 41 did lap 5; lap 4 is kept, lap 5 added, no duplicates
	d.L[1].Ls, d.L[1].LsTm, d.L[1].TTm = 5, "53.000", "4:50.615"
	out = strings.Join(h.Lines(d), "\n")
	if strings.Count(out, `$J,"1768900"`) != 2 || !strings.Contains(out, `$J,"1768900","00:00:53.000","00:04:50.615"`) {
		t.Errorf("laps not accumulated:\n%s", out)
	}
	// new session resets
	d.ID = "S-2"
	if out = strings.Join(h.Lines(d), "\n"); strings.Count(out, `$J,"1768900"`) != 1 {
		t.Errorf("not reset:\n%s", out)
	}
}

func TestPickSession(t *testing.T) {
	s, _ := pickSession([]shSession{{ID: "a", F: 3, Stod: "09-12-2026 19:56:00.000"}, {ID: "b", F: 0, Stod: "09-12-2026 19:00:00.000"}, {ID: "c", F: 3, Stod: "09-12-2026 20:00:00.000"}})
	if s.ID != "b" {
		t.Fatal(s.ID)
	}
	s, _ = pickSession([]shSession{{ID: "a", F: 3, Stod: "09-12-2026 19:56:00.000"}, {ID: "c", F: 4, Stod: "09-12-2026 20:00:00.000"}})
	if s.ID != "c" {
		t.Fatal(s.ID)
	}
	if shMs("1:30.538") != 90538 || shMs("51.634") != 51634 || shMs("00:04:33.000") != 273000 {
		t.Fatal("shMs")
	}
}

func TestRunSpeedhiveMock(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/api/events", func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"LiveEvents":[{"id":"OTHER-1","n":"x","dt":"09-12-2026 00:00:00.000"},{"id":"ACC-5","n":"New event","dt":"07-12-2026 00:00:00.000"},{"id":"ACC-4","n":"old","dt":"01-12-2026 00:00:00.000"}]}`))
	})
	mux.HandleFunc("/api/events/ACC-5", func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"ss":[{"id":"S-0","f":3,"stod":"09-12-2026 19:00:00.000"},{"id":"S-1","f":0,"stod":"09-12-2026 20:41:00.000"}]}`))
	})
	mux.HandleFunc("/api/events/ACC-5/sessions/S-1/data", func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(shSample))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()
	speedhiveAPI = srv.URL + "/api"
	b := NewBoard()
	cfg := defaults()
	cfg.SpeedhiveAccount = "ACC"
	go runSpeedhive(&cfg, b)
	time.Sleep(2500 * time.Millisecond)
	snap := b.Snapshot()
	lines := snap["lines"].([]string)
	if snap["source"] != "speedhive" || snap["connected"] != true || len(lines) < 10 {
		t.Fatalf("%v", snap)
	}
}
