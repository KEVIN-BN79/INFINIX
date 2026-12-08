package tproxy

import (
	"reflect"
	"testing"
)

func TestUserRoutes(t *testing.T) {
	tests := []struct {
		name string
		tags []string
		want map[string]Route
	}{
		{
			name: "order and duplicates do not move ports; blank means server default",
			tags: []string{"warp", "", "de", "warp"},
			want: map[string]Route{
				"de":   {Tag: "tunnel-out-0", Port: UserRouteBasePort},
				"warp": {Tag: "tunnel-out-1", Port: UserRouteBasePort + 1},
			},
		},
		{
			name: "tags past the port range are dropped",
			tags: manyTags(userRouteMax + 2),
			want: nil,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := UserRoutes(tt.tags)
			if tt.want == nil {
				if len(got) != userRouteMax {
					t.Fatalf("got %d routes, want %d", len(got), userRouteMax)
				}
				for _, r := range got {
					if r.Port >= UserRouteBasePort+userRouteMax {
						t.Fatalf("port %d is past the range", r.Port)
					}
				}
				return
			}
			if !reflect.DeepEqual(got, tt.want) {
				t.Fatalf("UserRoutes(%v) = %v, want %v", tt.tags, got, tt.want)
			}
		})
	}
}

func manyTags(n int) []string {
	tags := make([]string, n)
	for i := range tags {
		tags[i] = string(rune('a'+i/26)) + string(rune('a'+i%26))
	}
	return tags
}
