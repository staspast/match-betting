pub fn calculate_points(ph: i32, pa: i32, ah: i32, aa: i32) -> i32 {
    if ph == ah && pa == aa {
        return 3;
    }
    
    let p_diff = ph - pa;
    let a_diff = ah - aa;
    if p_diff == a_diff {
        return 2;
    }

    let p_outcome = p_diff.signum();
    let a_outcome = a_diff.signum();
    if p_outcome == a_outcome {
        return 1;
    }

    0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_calculate_points() {
        // Exact score
        assert_eq!(calculate_points(2, 1, 2, 1), 3);
        assert_eq!(calculate_points(1, 1, 1, 1), 3);

        // Goal difference (match winner)
        assert_eq!(calculate_points(3, 2, 2, 1), 2);
        assert_eq!(calculate_points(2, 0, 3, 1), 2);
        // Goal difference (match draw)
        assert_eq!(calculate_points(1, 1, 2, 2), 2);

        // Correct outcome (match winner)
        assert_eq!(calculate_points(2, 0, 1, 0), 1);
        assert_eq!(calculate_points(2, 1, 3, 0), 1);

        // Incorrect outcome
        assert_eq!(calculate_points(2, 1, 0, 2), 0);
        assert_eq!(calculate_points(1, 1, 2, 1), 0);
    }
}
